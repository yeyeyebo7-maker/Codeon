//! Anthropic Messages & Codeon Messages provider example.

#[cfg(all(feature = "anthropic", feature = "codeon"))]
mod example {
    use codeon_ai::providers::anthropic::{self, AnthropicOptions, AnthropicThinking};
    use codeon_ai::providers::codeon;
    use codeon_ai::{Client, ModelDefinition, Request, Result, Secret};

    pub async fn run(client: &Client) -> Result<String> {
        // #region providers
        // Without `.api_key(...)`, `anthropic::Anthropic::from_env()` reads `ANTHROPIC_API_KEY` lazily into `x-api-key`.
        let _claude = anthropic::Anthropic::from_env()
            .api_key(Secret::new("fixture"))
            .model("claude-sonnet-4-6");

        // Typed Anthropic options (thinking, effort, speed, ...) merge cleanly alongside unknown native keys.
        let _thinking_req = Request::prompt(_claude, "Explain ownership.")
            .provider_options(AnthropicOptions::new().thinking(AnthropicThinking::enabled(2_048)));

        // Codeon serves Anthropic Messages under its `messages` API.
        let model = codeon::Codeon::from_env()
            .api_key("fixture")
            .model_with("claude-haiku-5-5", ModelDefinition::api("messages"))?;
        let answer = client
            .text(Request::prompt(model, "Reply with exactly one word: hello").max_tokens(1024))
            .await?;
        // #endregion
        Ok(answer)
    }
}

#[cfg(all(
    feature = "reqwest-transport",
    feature = "anthropic",
    feature = "codeon"
))]
#[tokio::main]
async fn main() -> codeon_ai::Result<()> {
    let client = codeon_ai::Client::default_http();
    println!("{}", example::run(&client).await?);
    Ok(())
}

#[cfg(not(all(
    feature = "reqwest-transport",
    feature = "anthropic",
    feature = "codeon"
)))]
fn main() {}

#[cfg(all(test, feature = "anthropic", feature = "codeon"))]
mod tests {
    use std::sync::Arc;

    use codeon_ai::Client;
    use codeon_ai_replay::{CassetteTransport, ReplayOptions};

    #[tokio::test]
    async fn replays_codeon_messages_cassette() {
        let transport =
            CassetteTransport::load("codeon/answers-over-messages", ReplayOptions::default())
                .expect("cassette loads");
        let client = Client::builder()
            .transport(Arc::new(transport.clone()))
            .build()
            .unwrap();
        let answer = super::example::run(&client).await.unwrap();
        assert!(answer.to_ascii_lowercase().contains("hello"));
        transport.assert_exhausted();
    }
}
