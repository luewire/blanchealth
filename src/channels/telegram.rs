use std::time::Duration;

use anyhow::{Result, anyhow};
use chrono::Utc;
use futures_util::StreamExt;
use teloxide::{
    net::Download,
    prelude::*,
    types::{CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message, PhotoSize},
};

use crate::{
    ai::{analyze_food_with_key, answer_health_question_with_key, load_user_ai_key},
    channels::NeutralButton,
    config::{AppState, MAX_PHOTO_BYTES, MAX_TEXT_BYTES, is_allowed},
    convex::{ConvexClient, push_user_today_summary},
    db::{
        cleanup_stale_pending, configure_daily_report, food_memory_items, food_memory_report,
        get_or_create_user_for_channel, is_user_consented, log_water, log_weight, resolve_user,
        today_summary, today_totals, user_timezone, weekly_summary,
    },
    domain::{
        Channel, ChannelRef, StartLoginParse, UserId, first_command, format_estimate,
        is_confirmation, is_health_question, local_date_for_tz, onboarding_text,
        parse_start_login_arg, resolve_meal_local_date,
    },
    providers::google_health::{handle_connect_health, sync_google_health_for_user},
};

pub async fn handle_message(bot: &Bot, message: &Message, state: &AppState) -> Result<()> {
    if !message.chat.is_private() {
        return Ok(());
    }
    let Some(from) = message.from.as_ref() else {
        return Ok(());
    };
    let telegram_user_id = from.id.0 as i64;
    let chat_id = message.chat.id.0;
    let channel_ref = ChannelRef {
        channel: Channel::Telegram,
        external_id: telegram_user_id.to_string(),
        reply_target: Some(chat_id.to_string()),
    };
    let text = message.text().unwrap_or_default().trim();
    let command = first_command(text);

    if command == Some("/whoami") {
        reply(
            bot,
            message,
            &format!("Telegram user ID kamu: {telegram_user_id}"),
        )
        .await?;
        return Ok(());
    }
    match parse_start_login_arg(command, text) {
        StartLoginParse::Code(login_code) => {
            if let Some(convex_cfg) = state.convex.as_ref() {
                let display_name = display_name_from_user(from);
                let uid = get_or_create_user_for_channel(
                    &state.db,
                    &channel_ref,
                    Some(&display_name),
                    Utc::now().timestamp_millis(),
                    "Asia/Jakarta",
                )
                .await?;
                let client = ConvexClient {
                    http: &state.http,
                    config: convex_cfg,
                };
                let ok = client
                    .confirm_login_code(
                        login_code.trim(),
                        &telegram_user_id.to_string(),
                        Some(&display_name),
                        uid.0,
                    )
                    .await?;
                if ok {
                    reply_with_buttons(
                        bot,
                        message,
                        "Login dashboard BlancHealth terkonfirmasi! Silakan kembali ke browser Anda.\n\nAkun bot Anda juga sudah aktif — langsung kirim foto atau teks makanan untuk mencatat.",
                        &active_quick_buttons(),
                    )
                    .await?;
                } else {
                    reply(
                        bot,
                        message,
                        "Kode login tidak valid atau sudah kedaluwarsa. Buat kode baru di dashboard.",
                    )
                    .await?;
                }
            } else {
                reply(
                    bot,
                    message,
                    "Fitur login dashboard belum aktif di server ini (CONVEX_SITE_URL belum dikonfigurasi).",
                )
                .await?;
            }
            return Ok(());
        }
        StartLoginParse::InvalidArg if command == Some("/login") => {
            if !is_allowed(telegram_user_id) {
                reply(
                    bot,
                    message,
                    "BlancHealth masih dalam pengaturan pribadi. Akun ini belum diizinkan.",
                )
                .await?;
                return Ok(());
            }
            if let Some(convex_cfg) = state.convex.as_ref() {
                let display_name = display_name_from_user(from);
                let uid = get_or_create_user_for_channel(
                    &state.db,
                    &channel_ref,
                    Some(&display_name),
                    Utc::now().timestamp_millis(),
                    "Asia/Jakarta",
                )
                .await?;
                let client = ConvexClient {
                    http: &state.http,
                    config: convex_cfg,
                };
                let code = client
                    .issue_login_code(&telegram_user_id.to_string(), Some(&display_name), uid.0)
                    .await?;
                reply(
                    bot,
                    message,
                    &format!(
                        "Kode masuk dashboard BlancHealth Anda:\n\n{code}\n\nBerlaku 10 menit. Masukkan kode ini di halaman login dashboard web."
                    ),
                )
                .await?;
            } else {
                reply(
                    bot,
                    message,
                    "Fitur login dashboard belum aktif di server ini (CONVEX_SITE_URL belum dikonfigurasi).",
                )
                .await?;
            }
            return Ok(());
        }
        StartLoginParse::InvalidArg | StartLoginParse::None => {}
    }

    if !is_allowed(telegram_user_id) {
        reply(
            bot,
            message,
            "BlancHealth masih dalam pengaturan pribadi. Akun ini belum diizinkan.",
        )
        .await?;
        return Ok(());
    }

    if command == Some("/start") {
        if is_active_user(&state.db, &channel_ref).await?.is_some() {
            reply_with_buttons(
                bot,
                message,
                "Akun BlancHealth Anda sudah aktif — tidak perlu /start lagi. Langsung kirim foto atau teks makanan untuk mencatat, atau pilih menu di bawah.",
                &active_quick_buttons(),
            )
            .await?;
        } else {
            reply_with_buttons(bot, message, onboarding_text("/start"), &onboarding_buttons())
                .await?;
        }
        return Ok(());
    }

    if command == Some("/privacy") {
        if is_active_user(&state.db, &channel_ref).await?.is_some() {
            reply(bot, message, onboarding_text("/privacy")).await?;
        } else {
            reply_with_buttons(
                bot,
                message,
                onboarding_text("/privacy"),
                &[NeutralButton {
                    label: "Setuju & Mulai".to_owned(),
                    callback_data: "onboarding:agree".to_owned(),
                }],
            )
            .await?;
        }
        return Ok(());
    }

    if command == Some("/help") {
        reply(bot, message, onboarding_text("/help")).await?;
        return Ok(());
    }

    if command == Some("/link") {
        let code = text.strip_prefix("/link").unwrap_or("").trim();
        if code.is_empty() {
            reply(bot, message, "Gunakan format: /link <KODE_DARI_DASHBOARD>").await?;
            return Ok(());
        }
        let Some(convex_cfg) = state.convex.as_ref() else {
            reply(
                bot,
                message,
                "Fitur pairing dashboard belum aktif (CONVEX_SITE_URL belum dikonfigurasi).",
            )
            .await?;
            return Ok(());
        };
        let display_name = [Some(from.first_name.as_str()), from.last_name.as_deref()]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" ");
        let uid = get_or_create_user_for_channel(
            &state.db,
            &channel_ref,
            Some(&display_name),
            Utc::now().timestamp_millis(),
            "Asia/Jakarta",
        )
        .await?;
        let client = ConvexClient {
            http: &state.http,
            config: convex_cfg,
        };
        let ok = client
            .verify_link_code(code, "telegram", &telegram_user_id.to_string(), uid.0)
            .await?;
        if ok {
            reply(
                bot,
                message,
                "Akun Telegram berhasil ditautkan ke dashboard BlancHealth!",
            )
            .await?;
        } else {
            reply(
                bot,
                message,
                "Kode pairing tidak valid atau sudah kedaluwarsa. Buat kode baru di dashboard.",
            )
            .await?;
        }
        return Ok(());
    }

    if command == Some("/agree") {
        if is_active_user(&state.db, &channel_ref).await?.is_some() {
            reply_with_buttons(
                bot,
                message,
                "Akun Anda sudah aktif sebelumnya. Langsung kirim foto atau teks makanan untuk mencatat, atau pilih menu di bawah.",
                &active_quick_buttons(),
            )
            .await?;
            return Ok(());
        }
        let display_name = display_name_from_user(from);
        let uid = get_or_create_user_for_channel(
            &state.db,
            &channel_ref,
            Some(&display_name),
            Utc::now().timestamp_millis(),
            "Asia/Jakarta",
        )
        .await?;
        sqlx::query("UPDATE users SET display_name = ?, consented_at = ? WHERE user_id = ?")
            .bind(&display_name)
            .bind(Utc::now().timestamp_millis())
            .bind(uid)
            .execute(&state.db)
            .await?;
        reply_with_buttons(
            bot,
            message,
            "Persetujuan tersimpan dan akun Anda sudah aktif! Kirim deskripsi atau foto makanan untuk mulai mencatat.",
            &active_quick_buttons(),
        )
        .await?;
        return Ok(());
    }

    let Some(user_id) = is_active_user(&state.db, &channel_ref).await? else {
        reply_with_buttons(
            bot,
            message,
            "Akun belum aktif. Baca /privacy lalu tekan tombol Setuju & Mulai di bawah.",
            &onboarding_buttons(),
        )
        .await?;
        return Ok(());
    };

    match command {
        Some("/today") => {
            reply(
                bot,
                message,
                &today_summary(&state.db, user_id).await?,
            )
            .await?;
            return Ok(());
        }
        Some("/week") => {
            reply(
                bot,
                message,
                &weekly_summary(&state.db, user_id).await?,
            )
            .await?;
            return Ok(());
        }
        Some("/memory") => {
            reply(
                bot,
                message,
                &food_memory_report(&state.db, user_id).await?,
            )
            .await?;
            return Ok(());
        }
        Some("/ask") => {
            let question = text.strip_prefix("/ask").unwrap_or("").trim();
            if question.is_empty() {
                reply(
                    bot,
                    message,
                    "Kirim pertanyaan setelah /ask, misalnya: /ask berapa protein yang sudah aku konsumsi hari ini?",
                )
                .await?;
                return Ok(());
            }
            let user_key = load_user_ai_key(&state.db, state.master_key.as_ref(), user_id).await;
            let answer = answer_health_question_with_key(
                &state.db,
                &state.http,
                user_id,
                question,
                user_key.as_deref(),
            )
            .await?;
            reply(bot, message, &answer).await?;
            return Ok(());
        }
        Some("/daily_report") => {
            let arg = text.strip_prefix("/daily_report").unwrap_or("").trim();
            let response = configure_daily_report(&state.db, user_id, arg).await?;
            reply(bot, message, &response).await?;
            return Ok(());
        }
        Some("/weight") => {
            let arg = text.strip_prefix("/weight").unwrap_or("").trim();
            let response = log_weight(&state.db, user_id, arg).await?;
            if let Some(cfg) = state.convex.as_ref() {
                let _ = crate::convex::push_user_workout_settings_to_convex(&state.db, &state.http, cfg, user_id).await;
                let _ = push_user_today_summary(&state.db, &state.http, cfg, user_id).await;
            }
            reply(bot, message, &response).await?;
            return Ok(());
        }
        Some("/program") => {
            let arg = text.strip_prefix("/program").unwrap_or("").trim();
            let (msg_text, keyboard) =
                handle_program_telegram_command(state, user_id, arg).await?;
            bot.send_message(message.chat.id, msg_text)
                .reply_markup(keyboard)
                .await?;
            return Ok(());
        }
        Some("/water") => {
            let arg = text.strip_prefix("/water").unwrap_or("").trim();
            let response = log_water(&state.db, user_id, arg).await?;
            if let Some(cfg) = state.convex.as_ref() {
                let _ = push_user_today_summary(&state.db, &state.http, cfg, user_id).await;
            }
            reply(bot, message, &response).await?;
            return Ok(());
        }
        Some("/connect_health") => {
            let arg = text.strip_prefix("/connect_health").unwrap_or("").trim();
            let response = handle_connect_health(
                &state.db,
                &state.http,
                state.master_key.as_ref(),
                user_id,
                arg,
            )
            .await?;
            reply(bot, message, &response).await?;
            return Ok(());
        }
        Some("/sync_health") => {
            let response = sync_google_health_for_user(
                &state.db,
                &state.http,
                state.master_key.as_ref(),
                user_id,
            )
            .await?;
            if let Some(cfg) = state.convex.as_ref() {
                let _ = push_user_today_summary(&state.db, &state.http, cfg, user_id).await;
            }
            reply(bot, message, &response).await?;
            return Ok(());
        }
        Some("/disconnect_health") => {
            sqlx::query("DELETE FROM oauth_connections WHERE user_id = ? AND provider = 'google_health'")
                .bind(user_id)
                .execute(&state.db)
                .await?;
            reply(bot, message, "Koneksi Google Health diputuskan.").await?;
            return Ok(());
        }
        Some("/delete_data") => {
            reply_with_buttons(
                bot,
                message,
                "Yakin ingin menghapus profil dan seluruh catatan makanan BlancHealth Anda? Tindakan ini tidak bisa dibatalkan.",
                &[
                    NeutralButton {
                        label: "Ya, Hapus Data".to_owned(),
                        callback_data: "data:delete:confirm".to_owned(),
                    },
                    NeutralButton {
                        label: "Batal".to_owned(),
                        callback_data: "data:delete:cancel".to_owned(),
                    },
                ],
            )
            .await?;
            return Ok(());
        }
        Some("/cancel") => {
            cleanup_stale_pending(&state.db, user_id, Utc::now().timestamp_millis()).await?;
            let result = sqlx::query(
                "DELETE FROM meals WHERE id = (SELECT id FROM meals WHERE user_id = ? \
                 AND status = 'pending' ORDER BY created_at DESC LIMIT 1)",
            )
            .bind(user_id)
            .execute(&state.db)
            .await?;
            let text = if result.rows_affected() > 0 {
                "Catatan makanan yang menunggu konfirmasi dibatalkan."
            } else {
                "Tidak ada catatan yang menunggu konfirmasi."
            };
            reply(bot, message, text).await?;
            return Ok(());
        }
        _ => {}
    }

    if is_confirmation(text) {
        let now_ms = Utc::now().timestamp_millis();
        cleanup_stale_pending(&state.db, user_id, now_ms).await?;
        let mut tx = state.db.begin().await?;
        let pending = sqlx::query_as::<_, (i64, String)>(
            "SELECT id, name FROM meals WHERE user_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1",
        )
        .bind(user_id)
        .fetch_optional(&mut *tx)
        .await?;
        let name = if let Some((id, name)) = pending {
            sqlx::query("UPDATE meals SET status = 'confirmed' WHERE id = ?")
                .bind(id)
                .execute(&mut *tx)
                .await?;
            Some(name)
        } else {
            None
        };
        tx.commit().await?;
        let response = if let Some(food) = name {
            if let Some(cfg) = state.convex.as_ref()
                && let Err(err) = push_user_today_summary(&state.db, &state.http, cfg, user_id).await
            {
                log::warn!("push_user_today_summary failed for user {user_id}: {err:#}");
            }
            let now_utc = Utc::now();
            let totals = today_totals(&state.db, user_id, now_utc).await?;
            let rescue = crate::workout::post_meal_protein_rescue_tip(
                &state.db,
                user_id,
                now_utc,
                totals[0],
                totals[1],
            )
            .await
            .ok()
            .flatten()
            .unwrap_or_default();
            format!(
                "Tersimpan: {food}.\nTotal hari ini: ~{} kkal · protein {} g · karbohidrat {} g · lemak {} g.{rescue}\nGunakan /today untuk detail atau /week untuk tren mingguan.",
                totals[0].round() as i64,
                totals[1].round() as i64,
                totals[2].round() as i64,
                totals[3].round() as i64,
            )
        } else {
            "Belum ada catatan yang menunggu konfirmasi.".to_owned()
        };
        reply(bot, message, &response).await?;
        return Ok(());
    }

    if text.is_empty() && message.photo().is_none() {
        reply(
            bot,
            message,
            "Kirim teks atau foto makanan, atau gunakan /help untuk melihat perintah.",
        )
        .await?;
        return Ok(());
    }
    if text.len() > MAX_TEXT_BYTES {
        reply(
            bot,
            message,
            "Teks terlalu panjang. Coba kirim deskripsi yang lebih singkat.",
        )
        .await?;
        return Ok(());
    }

    if message.photo().is_none() && is_health_question(text) {
        let user_key = load_user_ai_key(&state.db, state.master_key.as_ref(), user_id).await;
        let answer = answer_health_question_with_key(
            &state.db,
            &state.http,
            user_id,
            text,
            user_key.as_deref(),
        )
        .await?;
        reply(bot, message, &answer).await?;
        return Ok(());
    }

    let _photo_permit = if message.photo().is_some() {
        match tokio::time::timeout(Duration::from_secs(15), state.photo_semaphore.acquire()).await {
            Ok(Ok(permit)) => Some(permit),
            Ok(Err(_)) | Err(_) => {
                reply(
                    bot,
                    message,
                    "Antrean pemrosesan foto sedang penuh. Coba kirim ulang beberapa detik lagi.",
                )
                .await?;
                return Ok(());
            }
        }
    } else {
        None
    };

    let status_msg = bot
        .send_message(message.chat.id, "Sedang memperkirakan makanan dan nutrisinya…")
        .await
        .ok();
    let photo = if let Some(media_photo) = message.photo() {
        let Some(selected) = select_optimal_photo(media_photo) else {
            reply_or_edit(
                bot,
                message,
                status_msg.as_ref(),
                "Foto tidak terbaca. Coba kirim ulang.",
            )
            .await?;
            return Ok(());
        };
        if selected.file.size as usize > MAX_PHOTO_BYTES {
            reply_or_edit(
                bot,
                message,
                status_msg.as_ref(),
                "Ukuran foto maksimal MVP adalah 8 MiB. Coba kirim foto yang lebih kecil.",
            )
            .await?;
            return Ok(());
        }
        Some(download_photo(bot, &selected.file.id).await?)
    } else {
        None
    };

    let description = if !text.is_empty() {
        text
    } else {
        message.caption().unwrap_or("")
    };
    let memory_hints = food_memory_items(&state.db, user_id, 8).await?;
    let user_key = load_user_ai_key(&state.db, state.master_key.as_ref(), user_id).await;
    let estimate = analyze_food_with_key(
        &state.http,
        description,
        photo.as_deref(),
        &memory_hints,
        user_key.as_deref(),
    )
    .await?;
    if !estimate.is_food {
        reply_or_edit(
            bot,
            message,
            status_msg.as_ref(),
            "Saya belum bisa mengenali makanan dari pesan itu. Kirim nama makanan atau foto yang lebih jelas.",
        )
        .await?;
        return Ok(());
    }

    let now_utc = Utc::now();
    let now_ms = now_utc.timestamp_millis();
    let tz_name = user_timezone(&state.db, user_id).await?;
    let today_date = local_date_for_tz(now_utc, &tz_name);
    let meal_date = resolve_meal_local_date(description, now_utc, &tz_name);
    let local_date = meal_date.format("%Y-%m-%d").to_string();
    cleanup_stale_pending(&state.db, user_id, now_ms).await?;
    let inserted = sqlx::query(
        "INSERT INTO meals (user_id, source_chat_id, source_message_id, name, portion, calories_kcal, \
         protein_grams, carbohydrate_grams, fat_grams, confidence, status, created_at, local_date, tz) \
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?) ON CONFLICT(source_chat_id, source_message_id) DO NOTHING",
    )
    .bind(user_id)
    .bind(chat_id)
    .bind(message.id.0)
    .bind(&estimate.name)
    .bind(&estimate.portion)
    .bind(estimate.calories_kcal)
    .bind(estimate.protein_grams)
    .bind(estimate.carbohydrate_grams)
    .bind(estimate.fat_grams)
    .bind(estimate.confidence)
    .bind(now_ms)
    .bind(&local_date)
    .bind(&tz_name)
    .execute(&state.db)
    .await?;
    if inserted.rows_affected() == 0 {
        return Ok(());
    }
    let meal_id = inserted.last_insert_rowid();
    let buttons = vec![
        NeutralButton {
            label: "Simpan".to_owned(),
            callback_data: format!("meal:confirm:{meal_id}"),
        },
        NeutralButton {
            label: "Batal".to_owned(),
            callback_data: format!("meal:cancel:{meal_id}"),
        },
    ];
    let mut body = format_estimate(&estimate);
    if meal_date != today_date {
        body.push_str(&format!("\n\nCatatan tanggal: {local_date}"));
    }
    reply_or_edit_with_buttons(bot, message, status_msg.as_ref(), &body, &buttons).await?;
    Ok(())
}

pub async fn handle_callback_query(
    bot: &Bot,
    q: &CallbackQuery,
    state: &AppState,
) -> Result<()> {
    let Some(data) = q.data.as_deref() else {
        return Ok(());
    };
    let telegram_user_id = q.from.id.0 as i64;
    if !is_allowed(telegram_user_id) {
        let _ = bot.answer_callback_query(q.id.clone()).await;
        return Ok(());
    }
    let channel_ref = ChannelRef {
        channel: Channel::Telegram,
        external_id: telegram_user_id.to_string(),
        reply_target: q.message.as_ref().map(|m| m.chat().id.0.to_string()),
    };

    if data == "onboarding:privacy" {
        let _ = bot.answer_callback_query(q.id.clone()).await;
        if let Some(msg) = q.message.as_ref() {
            if is_active_user(&state.db, &channel_ref).await?.is_some() {
                let _ = bot.send_message(msg.chat().id, onboarding_text("/privacy")).await;
            } else {
                let keyboard = InlineKeyboardMarkup::new(vec![vec![
                    InlineKeyboardButton::callback("Setuju & Mulai", "onboarding:agree"),
                ]]);
                let _ = bot
                    .send_message(msg.chat().id, onboarding_text("/privacy"))
                    .reply_markup(keyboard)
                    .await;
            }
        }
        return Ok(());
    }

    if data == "onboarding:agree" {
        let _ = bot.answer_callback_query(q.id.clone()).await;
        let already_active = is_active_user(&state.db, &channel_ref).await?.is_some();
        if !already_active {
            let display_name = display_name_from_user(&q.from);
            let uid = get_or_create_user_for_channel(
                &state.db,
                &channel_ref,
                Some(&display_name),
                Utc::now().timestamp_millis(),
                "Asia/Jakarta",
            )
            .await?;
            sqlx::query("UPDATE users SET display_name = ?, consented_at = ? WHERE user_id = ?")
                .bind(&display_name)
                .bind(Utc::now().timestamp_millis())
                .bind(uid)
                .execute(&state.db)
                .await?;
        }
        if let Some(msg) = q.message.as_ref() {
            let _ = bot
                .edit_message_reply_markup(msg.chat().id, msg.id())
                .await;
            let reply_msg = if already_active {
                "Akun Anda sudah aktif sebelumnya. Langsung kirim foto atau teks makanan untuk mencatat."
            } else {
                "Persetujuan tersimpan dan akun Anda sudah aktif! Kirim deskripsi atau foto makanan untuk mulai mencatat."
            };
            let row: Vec<InlineKeyboardButton> = active_quick_buttons()
                .into_iter()
                .map(|b| InlineKeyboardButton::callback(b.label, b.callback_data))
                .collect();
            let _ = bot
                .send_message(msg.chat().id, reply_msg)
                .reply_markup(InlineKeyboardMarkup::new(vec![row]))
                .await;
        }
        return Ok(());
    }

    let Some(user_id) = is_active_user(&state.db, &channel_ref).await? else {
        let _ = bot.answer_callback_query(q.id.clone()).await;
        return Ok(());
    };

    let (response_text, clear_markup) = if let Some(id_str) = data.strip_prefix("meal:confirm:") {
        let Ok(meal_id) = id_str.parse::<i64>() else {
            return Ok(());
        };
        let row: Option<(String,)> = sqlx::query_as(
            "SELECT name FROM meals WHERE id = ? AND user_id = ? AND status = 'pending'",
        )
        .bind(meal_id)
        .bind(user_id)
        .fetch_optional(&state.db)
        .await?;
        let text = if let Some((food,)) = row {
            sqlx::query("UPDATE meals SET status = 'confirmed' WHERE id = ?")
                .bind(meal_id)
                .execute(&state.db)
                .await?;
            if let Some(cfg) = state.convex.as_ref() {
                let _ = push_user_today_summary(&state.db, &state.http, cfg, user_id).await;
            }
            let now_utc = Utc::now();
            let totals = today_totals(&state.db, user_id, now_utc).await?;
            let rescue = crate::workout::post_meal_protein_rescue_tip(
                &state.db,
                user_id,
                now_utc,
                totals[0],
                totals[1],
            )
            .await
            .ok()
            .flatten()
            .unwrap_or_default();
            format!(
                "Tersimpan: {food}.\nTotal hari ini: ~{} kkal · protein {} g · karbohidrat {} g · lemak {} g.{rescue}",
                totals[0].round() as i64,
                totals[1].round() as i64,
                totals[2].round() as i64,
                totals[3].round() as i64,
            )
        } else {
            "Catatan sudah diproses atau dibatalkan.".to_owned()
        };
        (text, true)
    } else if let Some(id_str) = data.strip_prefix("meal:cancel:") {
        let Ok(meal_id) = id_str.parse::<i64>() else {
            return Ok(());
        };
        let res = sqlx::query("DELETE FROM meals WHERE id = ? AND user_id = ? AND status = 'pending'")
            .bind(meal_id)
            .bind(user_id)
            .execute(&state.db)
            .await?;
        let text = if res.rows_affected() > 0 {
            "Catatan makanan dibatalkan.".to_owned()
        } else {
            "Catatan sudah diproses atau tidak ditemukan.".to_owned()
        };
        (text, true)
    } else if data == "data:delete:confirm" {
        sqlx::query("DELETE FROM users WHERE user_id = ?")
            .bind(user_id)
            .execute(&state.db)
            .await?;
        (
            "Profil dan catatan makanan BlancHealth sudah dihapus. Jika ingin memulai lagi nanti, kirim /start.".to_owned(),
            true,
        )
    } else if data == "data:delete:cancel" {
        ("Penghapusan data dibatalkan.".to_owned(), true)
    } else if let Some(prog_action) = data.strip_prefix("prog:") {
        let _ = bot.answer_callback_query(q.id.clone()).await;
        let (msg_text, keyboard) =
            handle_program_telegram_command(state, user_id, prog_action).await?;
        if let Some(msg) = q.message.as_ref() {
            let edited = bot
                .edit_message_text(msg.chat().id, msg.id(), msg_text.clone())
                .reply_markup(keyboard.clone())
                .await;
            if edited.is_err() {
                let _ = bot
                    .send_message(msg.chat().id, msg_text)
                    .reply_markup(keyboard)
                    .await;
            }
        }
        return Ok(());
    } else if data == "cmd:today" {
        (today_summary(&state.db, user_id).await?, false)
    } else if data == "cmd:week" {
        (weekly_summary(&state.db, user_id).await?, false)
    } else if data == "cmd:help" {
        (onboarding_text("/help").to_owned(), false)
    } else if data == "cmd:login_code" {
        if let Some(convex_cfg) = state.convex.as_ref() {
            let display_name = display_name_from_user(&q.from);
            let client = ConvexClient {
                http: &state.http,
                config: convex_cfg,
            };
            let code = client
                .issue_login_code(&telegram_user_id.to_string(), Some(&display_name), user_id.0)
                .await?;
            (
                format!(
                    "Kode masuk dashboard BlancHealth Anda:\n\n{code}\n\nBerlaku 10 menit. Masukkan kode ini di halaman login dashboard web."
                ),
                false,
            )
        } else {
            (
                "Fitur login dashboard belum aktif di server ini.".to_owned(),
                false,
            )
        }
    } else {
        return Ok(());
    };

    let _ = bot.answer_callback_query(q.id.clone()).await;
    if let Some(msg) = q.message.as_ref() {
        if clear_markup {
            let _ = bot
                .edit_message_reply_markup(msg.chat().id, msg.id())
                .await;
        }
        let _ = bot.send_message(msg.chat().id, response_text).await;
    }
    Ok(())
}

fn display_name_from_user(from: &teloxide::types::User) -> String {
    [Some(from.first_name.as_str()), from.last_name.as_deref()]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" ")
}

async fn is_active_user(db: &sqlx::SqlitePool, channel_ref: &ChannelRef) -> Result<Option<UserId>> {
    let Some(uid) = resolve_user(db, channel_ref).await? else {
        return Ok(None);
    };
    if is_user_consented(db, uid).await? {
        Ok(Some(uid))
    } else {
        Ok(None)
    }
}

fn onboarding_buttons() -> Vec<NeutralButton> {
    vec![
        NeutralButton {
            label: "Baca Privasi".to_owned(),
            callback_data: "onboarding:privacy".to_owned(),
        },
        NeutralButton {
            label: "Setuju & Mulai".to_owned(),
            callback_data: "onboarding:agree".to_owned(),
        },
    ]
}

fn active_quick_buttons() -> Vec<NeutralButton> {
    vec![
        NeutralButton {
            label: "Ringkasan Hari Ini".to_owned(),
            callback_data: "cmd:today".to_owned(),
        },
        NeutralButton {
            label: "Kode Login Web".to_owned(),
            callback_data: "cmd:login_code".to_owned(),
        },
        NeutralButton {
            label: "Bantuan".to_owned(),
            callback_data: "cmd:help".to_owned(),
        },
    ]
}

async fn reply_with_buttons(
    bot: &Bot,
    message: &Message,
    text: &str,
    buttons: &[NeutralButton],
) -> Result<()> {
    let row: Vec<InlineKeyboardButton> = buttons
        .iter()
        .map(|b| InlineKeyboardButton::callback(b.label.clone(), b.callback_data.clone()))
        .collect();
    let keyboard = InlineKeyboardMarkup::new(vec![row]);
    bot.send_message(message.chat.id, text.chars().take(4000).collect::<String>())
        .reply_markup(keyboard)
        .await?;
    Ok(())
}

async fn download_photo(bot: &Bot, file_id: &teloxide::types::FileId) -> Result<Vec<u8>> {
    let file = bot.get_file(file_id.clone()).await?;
    let mut stream = bot.download_file_stream(&file.path);
    let mut bytes = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        if bytes.len() + chunk.len() > MAX_PHOTO_BYTES {
            return Err(anyhow!("photo exceeds the 8 MiB limit"));
        }
        bytes.extend_from_slice(&chunk);
    }
    if bytes.is_empty() {
        return Err(anyhow!("empty photo received"));
    }
    Ok(bytes)
}

pub fn select_optimal_photo(photos: &[PhotoSize]) -> Option<&PhotoSize> {
    photos
        .iter()
        .filter(|p| p.width.max(p.height) >= 800)
        .min_by_key(|p| p.width.max(p.height))
        .or_else(|| {
            photos
                .iter()
                .filter(|p| p.width.max(p.height) >= 640)
                .min_by_key(|p| p.width.max(p.height))
        })
        .or_else(|| photos.last())
}

async fn reply_or_edit(
    bot: &Bot,
    message: &Message,
    status_msg: Option<&Message>,
    text: &str,
) -> Result<()> {
    let clipped = text.chars().take(4000).collect::<String>();
    if let Some(status) = status_msg {
        if bot
            .edit_message_text(status.chat.id, status.id, clipped.clone())
            .await
            .is_ok()
        {
            return Ok(());
        }
    }
    bot.send_message(message.chat.id, clipped).await?;
    Ok(())
}

async fn reply_or_edit_with_buttons(
    bot: &Bot,
    message: &Message,
    status_msg: Option<&Message>,
    text: &str,
    buttons: &[NeutralButton],
) -> Result<()> {
    let row: Vec<InlineKeyboardButton> = buttons
        .iter()
        .map(|b| InlineKeyboardButton::callback(b.label.clone(), b.callback_data.clone()))
        .collect();
    let keyboard = InlineKeyboardMarkup::new(vec![row]);
    let clipped = text.chars().take(4000).collect::<String>();
    if let Some(status) = status_msg {
        if bot
            .edit_message_text(status.chat.id, status.id, clipped.clone())
            .reply_markup(keyboard.clone())
            .await
            .is_ok()
        {
            return Ok(());
        }
    }
    bot.send_message(message.chat.id, clipped)
        .reply_markup(keyboard)
        .await?;
    Ok(())
}

async fn reply(bot: &Bot, message: &Message, text: &str) -> Result<()> {
    bot.send_message(message.chat.id, text.chars().take(4000).collect::<String>())
        .await?;
    Ok(())
}

async fn handle_program_telegram_command(
    state: &AppState,
    user_id: UserId,
    raw_arg: &str,
) -> Result<(String, InlineKeyboardMarkup)> {
    use crate::workout::{
        EquipmentProfile, ReadinessChoice, WorkoutMode, format_program_status_message,
        load_workout_settings, save_workout_settings_and_targets,
        set_session_status_or_readiness, sync_and_get_adherence,
    };

    let now_utc = Utc::now();
    let now_ms = now_utc.timestamp_millis();
    let tz_name = user_timezone(&state.db, user_id).await?;
    let local_date = local_date_for_tz(now_utc, &tz_name)
        .format("%Y-%m-%d")
        .to_string();

    let mut settings = load_workout_settings(&state.db, user_id).await?;
    let is_musculo = crate::workout::musculo::is_musculo_user(&state.db, user_id, &settings).await?;
    let arg = raw_arg.trim().to_lowercase();
    let mut changed_settings = false;
    let mut changed_summary = false;

    if is_musculo {
        match arg.as_str() {
            "" | "today" | "status" => {}
            "on" | "aktif" => {
                settings.enabled = true;
                settings = save_workout_settings_and_targets(
                    &state.db,
                    user_id,
                    settings,
                    &local_date,
                    now_ms,
                )
                .await?;
                changed_settings = true;
                changed_summary = true;
            }
            "off" | "nonaktif" => {
                settings.enabled = false;
                settings = save_workout_settings_and_targets(
                    &state.db,
                    user_id,
                    settings,
                    &local_date,
                    now_ms,
                )
                .await?;
                changed_settings = true;
                changed_summary = true;
            }
            "rest" | "istirahat" => {
                if !settings.enabled {
                    settings.enabled = true;
                    settings = save_workout_settings_and_targets(
                        &state.db,
                        user_id,
                        settings,
                        &local_date,
                        now_ms,
                    )
                    .await?;
                    changed_settings = true;
                }
                let _ = crate::workout::musculo::upsert_musculo_log(
                    &state.db,
                    user_id,
                    crate::workout::musculo::MusculoLogInput {
                        local_date: local_date.clone(),
                        timestamp_ms: Some(now_ms),
                        status: "rest".to_owned(),
                        light_kind: None,
                        did_strength_training: false,
                        plan_key: None,
                        outbound: None,
                        inbound: None,
                        outbound_minutes: 0,
                        inbound_minutes: 0,
                        soreness: None,
                        treadmill_type: None,
                        treadmill_minutes: 0,
                        treadmill_rpe: 0,
                        strength_duration: 0,
                        strength_rpe: 0,
                        duration: 0,
                        rpe: 0,
                        is_hard_treadmill: false,
                        is_heavy_legs: false,
                        is_heavy_strength: false,
                        exercises_actual: vec![],
                        notes: "Dicatat via Telegram /program rest".to_owned(),
                    },
                    now_ms,
                )
                .await?;
                changed_summary = true;
            }
            _ => {}
        }

        if let Some(cfg) = state.convex.as_ref() {
            if changed_settings {
                let _ = crate::convex::push_user_workout_settings_to_convex(
                    &state.db,
                    &state.http,
                    cfg,
                    user_id,
                )
                .await;
            }
            if changed_summary {
                let _ = push_user_today_summary(&state.db, &state.http, cfg, user_id).await;
            }
        }

        let (sleep_mins, _) =
            crate::db::overnight_sleep_for_date(&state.db, user_id, &local_date, &tz_name).await?;
        let body = crate::workout::musculo::format_musculo_telegram_status(
            &state.db,
            user_id,
            &settings,
            &local_date,
            sleep_mins,
        )
        .await?;
        let keyboard = if !settings.enabled {
            InlineKeyboardMarkup::new(vec![vec![InlineKeyboardButton::callback(
                "Aktifkan Musculo Gym",
                "prog:on",
            )]])
        } else {
            InlineKeyboardMarkup::new(vec![vec![
                InlineKeyboardButton::callback("🛌 Rest Hari Ini", "prog:rest"),
                InlineKeyboardButton::callback("Matikan", "prog:off"),
            ]])
        };
        return Ok((body, keyboard));
    }

    match arg.as_str() {
        "" | "today" | "status" => {}
        "on" | "aktif" => {
            settings.enabled = true;
            settings =
                save_workout_settings_and_targets(&state.db, user_id, settings, &local_date, now_ms)
                    .await?;
            changed_settings = true;
            changed_summary = true;
        }
        "off" | "nonaktif" => {
            settings.enabled = false;
            settings =
                save_workout_settings_and_targets(&state.db, user_id, settings, &local_date, now_ms)
                    .await?;
            changed_settings = true;
            changed_summary = true;
        }
        "done" | "selesai" => {
            if !settings.enabled {
                settings.enabled = true;
                settings = save_workout_settings_and_targets(
                    &state.db,
                    user_id,
                    settings,
                    &local_date,
                    now_ms,
                )
                .await?;
                changed_settings = true;
            }
            let _ = set_session_status_or_readiness(
                &state.db,
                user_id,
                &local_date,
                None,
                Some(true),
                "telegram",
                now_ms,
            )
            .await?;
            changed_summary = true;
        }
        "undo" | "batal_selesai" => {
            let _ = set_session_status_or_readiness(
                &state.db,
                user_id,
                &local_date,
                None,
                Some(false),
                "telegram",
                now_ms,
            )
            .await?;
            changed_summary = true;
        }
        "readiness:full" | "penuh" => {
            let _ = set_session_status_or_readiness(
                &state.db,
                user_id,
                &local_date,
                Some(ReadinessChoice::Full),
                None,
                "telegram",
                now_ms,
            )
            .await?;
            changed_summary = true;
        }
        "readiness:light" | "ringan" => {
            let _ = set_session_status_or_readiness(
                &state.db,
                user_id,
                &local_date,
                Some(ReadinessChoice::Light),
                None,
                "telegram",
                now_ms,
            )
            .await?;
            changed_summary = true;
        }
        "readiness:recovery" | "pemulihan" => {
            let _ = set_session_status_or_readiness(
                &state.db,
                user_id,
                &local_date,
                Some(ReadinessChoice::Recovery),
                None,
                "telegram",
                now_ms,
            )
            .await?;
            changed_summary = true;
        }
        other => {
            if let Some(m) = WorkoutMode::parse_exact(other.strip_prefix("mode:").unwrap_or(other))
            {
                settings.enabled = true;
                settings.mode = m;
                settings = save_workout_settings_and_targets(
                    &state.db,
                    user_id,
                    settings,
                    &local_date,
                    now_ms,
                )
                .await?;
                changed_settings = true;
                changed_summary = true;
            } else if let Some(eq) =
                EquipmentProfile::parse_exact(other.strip_prefix("eq:").unwrap_or(other))
            {
                settings.equipment = eq;
                settings = save_workout_settings_and_targets(
                    &state.db,
                    user_id,
                    settings,
                    &local_date,
                    now_ms,
                )
                .await?;
                changed_settings = true;
                changed_summary = true;
            }
        }
    }

    if let Some(cfg) = state.convex.as_ref() {
        if changed_settings {
            let _ = crate::convex::push_user_workout_settings_to_convex(
                &state.db,
                &state.http,
                cfg,
                user_id,
            )
            .await;
        }
        if changed_summary {
            let _ = push_user_today_summary(&state.db, &state.http, cfg, user_id).await;
        }
    }

    let (sleep_mins, _) =
        crate::db::overnight_sleep_for_date(&state.db, user_id, &local_date, &tz_name).await?;
    let adh = sync_and_get_adherence(&state.db, user_id, &local_date, &settings).await?;
    let body = format_program_status_message(&settings, &local_date, adh.as_ref(), sleep_mins);
    let keyboard = program_inline_keyboard(&settings, adh.as_ref());
    Ok((body, keyboard))
}

fn program_inline_keyboard(
    settings: &crate::workout::WorkoutSettingsRow,
    adh: Option<&crate::workout::AdherenceState>,
) -> InlineKeyboardMarkup {
    use crate::workout::{EquipmentProfile, ReadinessChoice, WorkoutMode};

    if !settings.enabled {
        return InlineKeyboardMarkup::new(vec![
            vec![
                InlineKeyboardButton::callback("Aktifkan: Hybrid", "prog:mode:hybrid"),
                InlineKeyboardButton::callback("Aktifkan: Otot", "prog:mode:strength"),
                InlineKeyboardButton::callback("Aktifkan: Lari", "prog:mode:endurance"),
            ],
        ]);
    }

    let mode_btn = |m: WorkoutMode, label: &str| {
        let prefix = if settings.mode == m { "• " } else { "" };
        InlineKeyboardButton::callback(
            format!("{prefix}{label}"),
            format!("prog:mode:{}", m.as_str()),
        )
    };
    let eq_btn = |e: EquipmentProfile, label: &str| {
        let prefix = if settings.equipment == e { "• " } else { "" };
        InlineKeyboardButton::callback(
            format!("{prefix}{label}"),
            format!("prog:eq:{}", e.as_str()),
        )
    };
    let readiness = adh
        .map(|a| a.readiness_choice)
        .unwrap_or(ReadinessChoice::Full);
    let r_btn = |r: ReadinessChoice, label: &str| {
        let prefix = if readiness == r { "• " } else { "" };
        InlineKeyboardButton::callback(
            format!("{prefix}{label}"),
            format!("prog:readiness:{}", r.as_str()),
        )
    };

    let is_completed = adh.is_some_and(|a| {
        a.status == "completed_manual" || a.status == "completed_wearable"
    });
    let action_row = if is_completed {
        vec![
            InlineKeyboardButton::callback("↩️ Batalkan Selesai", "prog:undo"),
            InlineKeyboardButton::callback("Matikan Program", "prog:off"),
        ]
    } else {
        vec![
            InlineKeyboardButton::callback("✅ Tandai Selesai Hari Ini", "prog:done"),
            InlineKeyboardButton::callback("Matikan", "prog:off"),
        ]
    };

    InlineKeyboardMarkup::new(vec![
        vec![
            mode_btn(WorkoutMode::Hybrid, "Hybrid"),
            mode_btn(WorkoutMode::Strength, "Otot"),
            mode_btn(WorkoutMode::Endurance, "Lari"),
        ],
        vec![
            eq_btn(EquipmentProfile::Gym, "Gym"),
            eq_btn(EquipmentProfile::Dumbbell, "Dumbbell"),
            eq_btn(EquipmentProfile::Home, "Rumah"),
        ],
        vec![
            r_btn(ReadinessChoice::Full, "Penuh"),
            r_btn(ReadinessChoice::Light, "Ringan"),
            r_btn(ReadinessChoice::Recovery, "Pemulihan"),
        ],
        action_row,
    ])
}
