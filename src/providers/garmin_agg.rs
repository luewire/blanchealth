use anyhow::{Result, anyhow};
use chrono::Utc;

use crate::{
    domain::local_date_for_tz,
    providers::{BoxFuture, CanonicalRecord, FetchPage, Metric, WearableProvider},
};

/// Adapter Garmin melalui agregator (mis. Terra / Rook / Open Wearables).
#[allow(dead_code)]
pub struct GarminAggProvider<'a> {
    pub http: &'a reqwest::Client,
    pub base_url: String,
    pub api_key: String,
}

impl<'a> WearableProvider for GarminAggProvider<'a> {
    fn id(&self) -> &'static str {
        "garmin_agg"
    }

    fn metrics(&self) -> &'static [Metric] {
        &[Metric::Steps, Metric::Sleep, Metric::Weight]
    }

    fn fetch_since<'b>(
        &'b self,
        aggregator_user_token: &'b str,
        metric: Metric,
        cursor: Option<&'b str>,
        tz_name: &'b str,
    ) -> BoxFuture<'b, Result<FetchPage>> {
        Box::pin(async move {
            let today = local_date_for_tz(Utc::now(), tz_name)
                .format("%Y-%m-%d")
                .to_string();
            let start = cursor.unwrap_or(&today);
            let endpoint = match metric {
                Metric::Steps => "daily",
                Metric::Sleep => "sleep",
                Metric::Weight => "body",
            };
            let url = format!(
                "{}/v2/{endpoint}?user_id={aggregator_user_token}&start_date={start}&end_date={today}",
                self.base_url.trim_end_matches('/')
            );
            let resp = self
                .http
                .get(&url)
                .header("x-api-key", &self.api_key)
                .send()
                .await?;
            if !resp.status().is_success() {
                return Err(anyhow!("Garmin aggregator API returned {}", resp.status()));
            }
            let payload: serde_json::Value = resp.json().await?;
            let raw = serde_json::to_string(&payload).ok();
            let mut records = Vec::new();
            if let Some(items) = payload.get("data").and_then(|v| v.as_array()) {
                for item in items {
                    if metric == Metric::Steps
                        && let Some(steps) = item
                            .pointer("/distance_data/steps")
                            .or_else(|| item.get("steps"))
                            .and_then(|v| v.as_i64())
                    {
                        records.push(CanonicalRecord::Steps {
                            source_id: today.clone(),
                            local_date: today.clone(),
                            steps,
                            raw_json: raw.clone(),
                        });
                    }
                }
            }
            Ok(FetchPage {
                records,
                next_cursor: Some(today),
            })
        })
    }
}
