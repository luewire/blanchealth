pub mod line;
pub mod telegram;
pub mod whatsapp;

use std::{future::Future, pin::Pin};

use anyhow::Result;

use crate::domain::Channel;

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NeutralButton {
    pub label: String,
    pub callback_data: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NeutralMessage {
    pub text: String,
    pub buttons: Vec<NeutralButton>,
}

#[allow(dead_code)]
impl NeutralMessage {
    pub fn text_only(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            buttons: Vec::new(),
        }
    }

    pub fn with_buttons(text: impl Into<String>, buttons: Vec<NeutralButton>) -> Self {
        Self {
            text: text.into(),
            buttons,
        }
    }
}

#[allow(dead_code)]
pub trait ChannelAdapter: Send + Sync {
    fn channel(&self) -> Channel;
    fn send<'a>(
        &'a self,
        reply_target: &'a str,
        message: &'a NeutralMessage,
    ) -> BoxFuture<'a, Result<()>>;
}
