use anyhow::{Result, anyhow};

use crate::{
    channels::{BoxFuture, ChannelAdapter, NeutralMessage},
    domain::Channel,
};

#[allow(dead_code)]
pub struct WhatsAppAdapter<'a> {
    pub http: &'a reqwest::Client,
    pub access_token: String,
    pub phone_number_id: String,
}

impl<'a> ChannelAdapter for WhatsAppAdapter<'a> {
    fn channel(&self) -> Channel {
        Channel::WhatsApp
    }

    fn send<'b>(
        &'b self,
        to_number: &'b str,
        message: &'b NeutralMessage,
    ) -> BoxFuture<'b, Result<()>> {
        Box::pin(async move {
            let url = format!(
                "https://graph.facebook.com/v21.0/{}/messages",
                self.phone_number_id
            );
            let body = if message.buttons.is_empty() {
                serde_json::json!({
                    "messaging_product": "whatsapp",
                    "to": to_number,
                    "type": "text",
                    "text": { "body": message.text.chars().take(4000).collect::<String>() }
                })
            } else {
                let buttons: Vec<_> = message
                    .buttons
                    .iter()
                    .take(3)
                    .map(|b| {
                        serde_json::json!({
                            "type": "reply",
                            "reply": { "id": b.callback_data, "title": b.label.chars().take(20).collect::<String>() }
                        })
                    })
                    .collect();
                serde_json::json!({
                    "messaging_product": "whatsapp",
                    "to": to_number,
                    "type": "interactive",
                    "interactive": {
                        "type": "button",
                        "body": { "text": message.text.chars().take(1024).collect::<String>() },
                        "action": { "buttons": buttons }
                    }
                })
            };

            let resp = self
                .http
                .post(&url)
                .bearer_auth(&self.access_token)
                .json(&body)
                .send()
                .await?;
            if !resp.status().is_success() {
                let status = resp.status();
                let err = resp.text().await.unwrap_or_default();
                return Err(anyhow!("WhatsApp Cloud API {status}: {err}"));
            }
            Ok(())
        })
    }
}
