use anyhow::{Result, anyhow};
use chrono::Utc;

use crate::{
    domain::local_date_for_tz,
    providers::{BoxFuture, CanonicalRecord, FetchPage, Metric, WearableProvider},
};

#[allow(dead_code)]
pub struct WhoopProvider<'a> {
    pub http: &'a reqwest::Client,
}

impl<'a> WearableProvider for WhoopProvider<'a> {
    fn id(&self) -> &'static str {
        "whoop"
    }

    fn metrics(&self) -> &'static [Metric] {
        &[Metric::Sleep, Metric::Weight]
    }

    fn fetch_since<'b>(
        &'b self,
        access_token: &'b str,
        metric: Metric,
        cursor: Option<&'b str>,
        tz_name: &'b str,
    ) -> BoxFuture<'b, Result<FetchPage>> {
        Box::pin(async move {
            let base = "https://api.prod.whoop.com/developer/v1";
            match metric {
                Metric::Sleep => {
                    let mut url = format!("{base}/activity/sleep?limit=10");
                    if let Some(c) = cursor {
                        url.push_str(&format!("&nextToken={c}"));
                    }
                    let resp = self.http.get(&url).bearer_auth(access_token).send().await?;
                    if !resp.status().is_success() {
                        return Err(anyhow!("Whoop sleep API returned {}", resp.status()));
                    }
                    let payload: serde_json::Value = resp.json().await?;
                    let raw = serde_json::to_string(&payload).ok();
                    let records = parse_whoop_sleep(&payload, raw.as_deref());
                    let next_cursor = payload
                        .get("next_token")
                        .and_then(|v| v.as_str())
                        .map(str::to_owned);
                    Ok(FetchPage {
                        records,
                        next_cursor,
                    })
                }
                Metric::Weight => {
                    let resp = self
                        .http
                        .get(format!("{base}/user/measurement/body"))
                        .bearer_auth(access_token)
                        .send()
                        .await?;
                    if !resp.status().is_success() {
                        return Err(anyhow!("Whoop body API returned {}", resp.status()));
                    }
                    let payload: serde_json::Value = resp.json().await?;
                    let raw = serde_json::to_string(&payload).ok();
                    let mut records = Vec::new();
                    if let Some(kg) = payload.get("weight_kilogram").and_then(|v| v.as_f64()) {
                        let now = Utc::now();
                        let day = local_date_for_tz(now, tz_name).format("%Y-%m-%d").to_string();
                        records.push(CanonicalRecord::Weight {
                            source_id: Some(format!("whoop-body-{day}")),
                            weight_kg: kg,
                            recorded_at: now.timestamp_millis(),
                            raw_json: raw,
                        });
                    }
                    Ok(FetchPage {
                        records,
                        next_cursor: None,
                    })
                }
                Metric::Steps => Ok(FetchPage::default()),
            }
        })
    }
}

pub fn parse_whoop_sleep(
    payload: &serde_json::Value,
    raw: Option<&str>,
) -> Vec<CanonicalRecord> {
    let mut out = Vec::new();
    let Some(records) = payload.get("records").and_then(|v| v.as_array()) else {
        return out;
    };
    for r in records {
        let id = r
            .get("id")
            .and_then(|v| v.as_i64().map(|n| n.to_string()).or_else(|| v.as_str().map(str::to_owned)))
            .unwrap_or_default();
        let start_s = r.get("start").and_then(|v| v.as_str());
        let end_s = r.get("end").and_then(|v| v.as_str());
        if let (Some(s), Some(e)) = (start_s, end_s)
            && !id.is_empty()
            && let (Ok(sdt), Ok(edt)) = (
                chrono::DateTime::parse_from_rfc3339(s),
                chrono::DateTime::parse_from_rfc3339(e),
            )
        {
            let mins = ((edt.timestamp_millis() - sdt.timestamp_millis()) / 60_000).max(0);
            out.push(CanonicalRecord::Sleep {
                source_id: id,
                start_at: sdt.timestamp_millis(),
                end_at: edt.timestamp_millis(),
                duration_minutes: mins,
                raw_json: raw.map(str::to_owned),
            });
        }
    }
    out
}
