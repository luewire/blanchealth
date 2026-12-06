use anyhow::{Result, anyhow};

use crate::{
    channels::{BoxFuture, ChannelAdapter, NeutralMessage},
    domain::Channel,
};

#[allow(dead_code)]
pub struct LineAdapter<'a> {
    pub http: &'a reqwest::Client,
    pub channel_access_token: String,
}

impl<'a> ChannelAdapter for LineAdapter<'a> {
    fn channel(&self) -> Channel {
        Channel::Line
    }

    fn send<'b>(
        &'b self,
        to_user_id: &'b str,
        message: &'b NeutralMessage,
    ) -> BoxFuture<'b, Result<()>> {
        Box::pin(async move {
            let mut msg_obj = serde_json::json!({
                "type": "text",
                "text": message.text.chars().take(4000).collect::<String>()
            });
            if !message.buttons.is_empty() {
                let items: Vec<_> = message
                    .buttons
                    .iter()
                    .take(13)
                    .map(|b| {
                        serde_json::json!({
                            "type": "action",
                            "action": {
                                "type": "postback",
                                "label": b.label.chars().take(20).collect::<String>(),
                                "data": b.callback_data
                            }
                        })
                    })
                    .collect();
                msg_obj["quickReply"] = serde_json::json!({ "items": items });
            }

            let body = serde_json::json!({
                "to": to_user_id,
                "messages": [msg_obj]
            });

            let resp = self
                .http
                .post("https://api.line.me/v2/bot/message/push")
                .bearer_auth(&self.channel_access_token)
                .json(&body)
                .send()
                .await?;
            if !resp.status().is_success() {
                let status = resp.status();
                let err = resp.text().await.unwrap_or_default();
                return Err(anyhow!("LINE Messaging API {status}: {err}"));
            }
            Ok(())
        })
    }
}
