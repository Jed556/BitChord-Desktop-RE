use super::*;
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::post,
    Json, Router,
};
use std::{
    collections::VecDeque,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
};

fn credentials(bearer: &str) -> SpotifySession {
    SpotifySession {
        bearer: bearer.into(),
        client_token: "fixture-client-token".into(),
        app_version: "fixture-version".into(),
        user_agent: "fixture-user-agent".into(),
        expires: epoch_ms() + 3_600_000,
        token_revision: 1,
        ..Default::default()
    }
}

fn fixture_hashes() -> HashMap<String, String> {
    HashMap::from([("canvas".into(), "fixture-query-hash".into())])
}

#[test]
fn app_permissions_preserve_every_registered_player_command() {
    // Defining app permissions enables ACL checks for the local player too.
    // Compare against the handler registry so a permission change cannot silently
    // disable playback, storage, or another existing native command.
    let manifest: Value = serde_json::from_str(include_str!(concat!(
        env!("OUT_DIR"),
        "/acl-manifests.json"
    )))
    .unwrap();
    let permissions = &manifest["__app-acl__"]["permissions"];
    let main: std::collections::BTreeSet<_> = permissions["allow-main-commands"]["commands"]
        ["allow"]
        .as_array()
        .unwrap()
        .iter()
        .map(|value| value.as_str().unwrap())
        .collect();
    let handlers = include_str!("../main.rs")
        .split_once(".invoke_handler(tauri::generate_handler![")
        .unwrap()
        .1
        .split_once("])")
        .unwrap()
        .0;
    let expected: std::collections::BTreeSet<_> = handlers
        .split(',')
        .filter_map(|handler| handler.trim().rsplit("::").next())
        .filter(|command| !command.is_empty() && *command != "desktop_provider_token")
        .collect();
    assert!(!expected.is_empty());
    assert_eq!(main, expected);
    assert_eq!(
        permissions["allow-spotify-token-report"]["commands"]["allow"],
        json!(["desktop_provider_token"])
    );
}

#[test]
fn spotify_remote_pages_can_only_report_credentials() {
    let config: Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    let capabilities = config["app"]["security"]["capabilities"]
        .as_array()
        .unwrap();
    let main = capabilities
        .iter()
        .find(|cap| cap["identifier"] == "main")
        .unwrap();
    assert_eq!(main["windows"], json!(["main"]));
    assert!(main.get("remote").is_none());
    assert!(main["permissions"]
        .as_array()
        .unwrap()
        .contains(&json!("allow-main-commands")));
    let remote: Vec<_> = capabilities
        .iter()
        .filter(|cap| cap.get("remote").is_some())
        .collect();
    assert_eq!(remote.len(), 1);
    let spotify = remote[0];
    assert_eq!(spotify["local"], false);
    assert_eq!(
        spotify["windows"],
        json!(["signin", "spotify-service", "popup-*"])
    );
    assert_eq!(
        spotify["remote"]["urls"],
        json!(["https://open.spotify.com/*"])
    );
    assert_eq!(
        spotify["permissions"],
        json!(["allow-spotify-token-report"])
    );
}

#[tokio::test]
async fn passive_reads_share_a_failed_capture_until_its_cooldown_expires() {
    let service = ProviderService::default();
    let first = acquire_session(
        &service,
        false,
        None,
        || async { Err("fixture capture failure".into()) },
        || {},
    )
    .await
    .err()
    .unwrap();
    for _ in 0..10 {
        let error = acquire_session(
            &service,
            false,
            None,
            || async { panic!("a failed capture must not reopen Spotify during cooldown") },
            || {},
        )
        .await
        .err()
        .unwrap();
        assert_eq!(error, first);
    }
    assert_eq!(service.spotify.lock().unwrap().capture_generation, 1);
    service
        .spotify
        .lock()
        .unwrap()
        .capture_failure
        .as_mut()
        .unwrap()
        .at = Instant::now() - SESSION_RETRY_COOLDOWN - Duration::from_secs(1);
    let value = acquire_session(
        &service,
        false,
        None,
        || async {
            *service.spotify.lock().unwrap() = credentials("recovered-bearer");
            Ok(())
        },
        || {},
    )
    .await
    .unwrap();
    assert_eq!(value.bearer, "recovered-bearer");
    assert!(service.spotify.lock().unwrap().capture_failure.is_none());
}

#[tokio::test]
async fn an_explicit_refresh_can_retry_a_failed_capture_without_waiting_for_the_cooldown() {
    let service = ProviderService::default();
    acquire_session(
        &service,
        false,
        None,
        || async { Err("fixture first failure".into()) },
        || {},
    )
    .await
    .err()
    .unwrap();
    let value = acquire_session(
        &service,
        true,
        None,
        || async {
            let mut fresh = credentials("manual-retry");
            fresh.token_revision = 2;
            *service.spotify.lock().unwrap() = fresh;
            Ok(())
        },
        || {},
    )
    .await
    .unwrap();
    assert_eq!(value.bearer, "manual-retry");
}

#[tokio::test]
async fn concurrent_explicit_refreshes_share_a_failure_instead_of_reopening_the_helper() {
    let service = Arc::new(ProviderService::default());
    let opened = Arc::new(tokio::sync::Notify::new());
    let finish = Arc::new(tokio::sync::Notify::new());
    let first = tokio::spawn({
        let (service, opened, finish) = (service.clone(), opened.clone(), finish.clone());
        async move {
            acquire_session(
                &service,
                true,
                None,
                || async {
                    opened.notify_one();
                    finish.notified().await;
                    Err("shared failure".into())
                },
                || {},
            )
            .await
            .err()
            .unwrap()
        }
    });
    opened.notified().await;
    let second = tokio::spawn({
        let service = service.clone();
        async move {
            acquire_session(
                &service,
                true,
                None,
                || async { panic!("the queued refresh must reuse the completed failure") },
                || {},
            )
            .await
            .err()
            .unwrap()
        }
    });
    tokio::task::yield_now().await;
    assert!(!second.is_finished());
    finish.notify_one();
    assert_eq!(first.await.unwrap(), "shared failure");
    assert_eq!(second.await.unwrap(), "shared failure");
    assert_eq!(service.spotify.lock().unwrap().capture_generation, 1);
}

#[tokio::test]
async fn new_credentials_are_usable_even_while_an_old_capture_failure_is_cooling_down() {
    let service = ProviderService::default();
    acquire_session(
        &service,
        false,
        None,
        || async { Err("fixture capture failure".into()) },
        || {},
    )
    .await
    .err()
    .unwrap();
    {
        let mut stored = service.spotify.lock().unwrap();
        let fresh = credentials("signed-in-elsewhere");
        stored.bearer = fresh.bearer;
        stored.expires = fresh.expires;
        stored.token_revision += 1;
    }
    let value = acquire_session(
        &service,
        false,
        None,
        || async { panic!("new credentials must be usable immediately") },
        || {},
    )
    .await
    .unwrap();
    assert_eq!(value.bearer, "signed-in-elsewhere");
}

#[tokio::test]
async fn cached_requests_do_not_open_the_helper() {
    let service = ProviderService::default();
    *service.spotify.lock().unwrap() = credentials("cached-bearer");
    for _ in 0..10 {
        let value = acquire_session(
            &service,
            false,
            None,
            || async { panic!("cached reads must not open Spotify") },
            || {},
        )
        .await
        .unwrap();
        assert_eq!(value.bearer, "cached-bearer");
    }
}

#[tokio::test]
async fn an_expired_session_is_captured_and_the_helper_closes_before_returning() {
    let service = ProviderService::default();
    let mut old = credentials("expired");
    old.expires = epoch_ms();
    *service.spotify.lock().unwrap() = old;
    let open = AtomicBool::new(false);
    let value = acquire_session(
        &service,
        false,
        None,
        || async {
            open.store(true, Ordering::SeqCst);
            *service.spotify.lock().unwrap() = credentials("new-bearer");
            Ok(())
        },
        || {
            open.store(false, Ordering::SeqCst);
        },
    )
    .await
    .unwrap();
    assert!(!open.load(Ordering::SeqCst));
    assert_eq!(value.bearer, "new-bearer");
    assert_eq!(value.client_token, "fixture-client-token");
    assert_eq!(service.spotify.lock().unwrap().bearer, value.bearer);
}

#[tokio::test]
async fn capture_failure_also_closes_the_helper() {
    let service = ProviderService::default();
    let closed = AtomicBool::new(false);
    let error = acquire_session(
        &service,
        false,
        None,
        || async { Err("fixture window failure".into()) },
        || {
            closed.store(true, Ordering::SeqCst);
        },
    )
    .await
    .err()
    .unwrap();
    assert_eq!(error, "fixture window failure");
    assert!(closed.load(Ordering::SeqCst));
}

#[tokio::test]
async fn cancelling_a_capture_closes_the_helper() {
    let service = Arc::new(ProviderService::default());
    let opened = Arc::new(tokio::sync::Notify::new());
    let closed = Arc::new(AtomicBool::new(false));
    let capture = tokio::spawn({
        let (service, opened, closed) = (service.clone(), opened.clone(), closed.clone());
        async move {
            acquire_session(
                &service,
                false,
                None,
                || async {
                    opened.notify_one();
                    std::future::pending::<Result<(), String>>().await
                },
                || {
                    closed.store(true, Ordering::SeqCst);
                },
            )
            .await
        }
    });
    opened.notified().await;
    capture.abort();
    assert!(capture.await.err().unwrap().is_cancelled());
    assert!(closed.load(Ordering::SeqCst));
    assert!(service.spotify_read.try_lock().is_ok());
}

#[tokio::test]
async fn concurrent_explicit_refreshes_reuse_the_first_new_capture() {
    let service = Arc::new(ProviderService::default());
    *service.spotify.lock().unwrap() = credentials("old-bearer");
    let opened = Arc::new(tokio::sync::Notify::new());
    let finish = Arc::new(tokio::sync::Notify::new());
    let first = tokio::spawn({
        let (service, opened, finish) = (service.clone(), opened.clone(), finish.clone());
        async move {
            acquire_session(
                &service,
                true,
                None,
                || async {
                    opened.notify_one();
                    finish.notified().await;
                    let mut fresh = credentials("shared-refresh");
                    fresh.token_revision = 2;
                    *service.spotify.lock().unwrap() = fresh;
                    Ok(())
                },
                || {},
            )
            .await
            .unwrap()
        }
    });
    opened.notified().await;
    let second = tokio::spawn({
        let service = service.clone();
        async move {
            acquire_session(
                &service,
                true,
                None,
                || async { panic!("concurrent refresh must reuse the new capture") },
                || {},
            )
            .await
            .unwrap()
        }
    });
    tokio::task::yield_now().await;
    assert!(!second.is_finished());
    finish.notify_one();
    assert_eq!(first.await.unwrap().bearer, "shared-refresh");
    assert_eq!(second.await.unwrap().bearer, "shared-refresh");
}

#[tokio::test]
async fn capture_waits_for_the_separate_client_token_report() {
    let service = Arc::new(ProviderService::default());
    let window_open = Arc::new(AtomicBool::new(false));
    let acquired = acquire_session(
        &service,
        false,
        None,
        || async {
            window_open.store(true, Ordering::SeqCst);
            let mut first = credentials("new-bearer");
            first.client_token.clear();
            *service.spotify.lock().unwrap() = first;
            let service = service.clone();
            let window_open = window_open.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(150)).await;
                assert!(window_open.load(Ordering::SeqCst));
                service.spotify.lock().unwrap().client_token = "late-client-token".into();
            });
            Ok(())
        },
        || {
            window_open.store(false, Ordering::SeqCst);
        },
    )
    .await
    .unwrap();
    assert_eq!(acquired.client_token, "late-client-token");
    assert!(!window_open.load(Ordering::SeqCst));
}

#[tokio::test]
async fn a_missing_optional_client_token_has_only_a_bounded_grace_period() {
    let service = ProviderService::default();
    let acquired = acquire_session(
        &service,
        false,
        None,
        || async {
            let mut value = credentials("new-bearer");
            value.client_token.clear();
            *service.spotify.lock().unwrap() = value;
            Ok(())
        },
        || {},
    )
    .await
    .unwrap();
    assert_eq!(acquired.bearer, "new-bearer");
    assert!(acquired.client_token.is_empty());
}

#[tokio::test]
async fn concurrent_reads_share_capture_and_do_not_close_an_in_progress_refresh() {
    let service = Arc::new(ProviderService::default());
    let opened = Arc::new(tokio::sync::Notify::new());
    let finish = Arc::new(tokio::sync::Notify::new());
    let closed = Arc::new(AtomicBool::new(false));
    let first = tokio::spawn({
        let (service, opened, finish, closed) = (
            service.clone(),
            opened.clone(),
            finish.clone(),
            closed.clone(),
        );
        async move {
            acquire_session(
                &service,
                false,
                None,
                || async {
                    *service.spotify.lock().unwrap() = credentials("shared-bearer");
                    opened.notify_one();
                    finish.notified().await;
                    Ok(())
                },
                || {
                    closed.store(true, Ordering::SeqCst);
                },
            )
            .await
            .unwrap()
        }
    });
    opened.notified().await;
    let second = tokio::spawn({
        let service = service.clone();
        async move {
            acquire_session(
                &service,
                false,
                None,
                || async { panic!("concurrent reads must share the first capture") },
                || {},
            )
            .await
            .unwrap()
        }
    });
    tokio::task::yield_now().await;
    assert!(!second.is_finished());
    assert!(!closed.load(Ordering::SeqCst));
    finish.notify_one();
    assert_eq!(first.await.unwrap().bearer, "shared-bearer");
    assert_eq!(second.await.unwrap().bearer, "shared-bearer");
    assert!(closed.load(Ordering::SeqCst));
}

#[tokio::test]
async fn an_explicit_refresh_waits_for_a_new_capture() {
    let service = Arc::new(ProviderService::default());
    *service.spotify.lock().unwrap() = credentials("old-bearer");
    let value = acquire_session(
        &service,
        true,
        None,
        || async {
            let service = service.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(150)).await;
                let mut value = credentials("refreshed-bearer");
                value.token_revision = 2;
                *service.spotify.lock().unwrap() = value;
            });
            Ok(())
        },
        || {},
    )
    .await
    .unwrap();
    assert_eq!(value.bearer, "refreshed-bearer");
}

#[tokio::test]
async fn rejected_credentials_reuse_a_concurrent_refresh_but_accept_a_new_client_token() {
    let service = ProviderService::default();
    let rejected = credentials("same-bearer");
    let mut fresh = rejected.clone();
    fresh.client_token = "refreshed-client-token".into();
    *service.spotify.lock().unwrap() = fresh;
    let value = acquire_session(
        &service,
        false,
        Some(&rejected),
        || async { panic!("another request already refreshed the credentials") },
        || {},
    )
    .await
    .unwrap();
    assert_eq!(value.client_token, "refreshed-client-token");
}

type Requests = Arc<Mutex<Vec<(HeaderMap, Value)>>>;
struct MockApi {
    endpoint: String,
    requests: Requests,
    server: tokio::task::JoinHandle<()>,
}
impl Drop for MockApi {
    fn drop(&mut self) {
        self.server.abort();
    }
}
async fn mock_api(replies: Vec<(StatusCode, Value)>) -> MockApi {
    let requests = Arc::new(Mutex::new(Vec::new()));
    let state = Arc::new((requests.clone(), Mutex::new(VecDeque::from(replies))));
    let router = Router::new()
        .route(
            "/",
            post(
                |State(state): State<Arc<(Requests, Mutex<VecDeque<(StatusCode, Value)>>)>>,
                 headers: HeaderMap,
                 Json(body): Json<Value>| async move {
                    state.0.lock().unwrap().push((headers, body));
                    let (status, body) = state
                        .1
                        .lock()
                        .unwrap()
                        .pop_front()
                        .expect("unexpected extra API retry");
                    (status, Json(body))
                },
            ),
        )
        .with_state(state);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}/", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        axum::serve(listener, router).await.unwrap();
    });
    MockApi {
        endpoint,
        requests,
        server,
    }
}
fn canvas_reply() -> Value {
    json!({"data":{"trackUnion":{"canvas":{"url":"https://example.com/canvas.mp4"}}}})
}

#[tokio::test]
async fn repeated_canvas_queries_work_with_the_helper_closed_and_only_captured_credentials() {
    let service = ProviderService::default();
    let helper_open = AtomicBool::new(false);
    let captured = acquire_session(
        &service,
        false,
        None,
        || async {
            helper_open.store(true, Ordering::SeqCst);
            *service.spotify.lock().unwrap() = credentials("captured-bearer");
            Ok(())
        },
        || {
            helper_open.store(false, Ordering::SeqCst);
        },
    )
    .await
    .unwrap();
    let api = mock_api(vec![(StatusCode::OK, canvas_reply()); 2]).await;
    for _ in 0..2 {
        assert!(!helper_open.load(Ordering::SeqCst));
        let response = query_with_credentials(
            &reqwest::Client::new(),
            &api.endpoint,
            "canvas",
            &json!({"trackUri":"spotify:track:fixture"}),
            captured.clone(),
            |_| async { panic!("valid credentials must not reopen the helper") },
            |_| std::future::ready(fixture_hashes()),
        )
        .await
        .unwrap();
        assert_eq!(response, canvas_reply());
    }
    let requests = api.requests.lock().unwrap();
    assert_eq!(requests.len(), 2);
    for (headers, body) in requests.iter() {
        assert_eq!(headers["authorization"], "Bearer captured-bearer");
        assert_eq!(headers["client-token"], "fixture-client-token");
        assert_eq!(headers["spotify-app-version"], "fixture-version");
        assert_eq!(headers["user-agent"], "fixture-user-agent");
        assert_eq!(body["operationName"], "canvas");
        assert_eq!(
            body["extensions"]["persistedQuery"]["sha256Hash"],
            "fixture-query-hash"
        );
    }
}

#[tokio::test]
async fn unauthorized_queries_refresh_once_then_retry_with_the_new_credentials() {
    let api = mock_api(vec![
        (
            StatusCode::UNAUTHORIZED,
            json!({"error":{"message":"expired"}}),
        ),
        (StatusCode::OK, canvas_reply()),
    ])
    .await;
    let refreshes = AtomicUsize::new(0);
    let value = query_with_credentials(
        &reqwest::Client::new(),
        &api.endpoint,
        "canvas",
        &json!({}),
        credentials("expired-bearer"),
        |rejected| {
            assert_eq!(rejected.bearer, "expired-bearer");
            refreshes.fetch_add(1, Ordering::SeqCst);
            std::future::ready(Ok(credentials("new-bearer")))
        },
        |_| std::future::ready(fixture_hashes()),
    )
    .await
    .unwrap();
    assert_eq!(value, canvas_reply());
    assert_eq!(refreshes.load(Ordering::SeqCst), 1);
    let requests = api.requests.lock().unwrap();
    assert_eq!(requests[0].0["authorization"], "Bearer expired-bearer");
    assert_eq!(requests[1].0["authorization"], "Bearer new-bearer");
}

#[tokio::test]
async fn repeated_authorization_rejections_stop_after_one_refresh() {
    let denied = json!({"errors":[{"extensions":{"code":"UNAUTHENTICATED"}}]});
    let api = mock_api(vec![(StatusCode::OK, denied); 2]).await;
    let refreshes = AtomicUsize::new(0);
    let error = query_with_credentials(
        &reqwest::Client::new(),
        &api.endpoint,
        "canvas",
        &json!({}),
        credentials("old-bearer"),
        |_| {
            refreshes.fetch_add(1, Ordering::SeqCst);
            std::future::ready(Ok(credentials("new-bearer")))
        },
        |_| std::future::ready(fixture_hashes()),
    )
    .await
    .err()
    .unwrap();
    assert!(error.contains("rejected the refreshed session"));
    assert_eq!(refreshes.load(Ordering::SeqCst), 1);
    assert_eq!(api.requests.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn query_hash_recovery_does_not_reopen_the_credential_helper() {
    let api = mock_api(vec![
        (
            StatusCode::OK,
            json!({"errors":[{"message":"PersistedQueryNotFound"}]}),
        ),
        (StatusCode::OK, canvas_reply()),
    ])
    .await;
    let refreshed = AtomicBool::new(false);
    let value = query_with_credentials(
        &reqwest::Client::new(),
        &api.endpoint,
        "canvas",
        &json!({}),
        credentials("valid-bearer"),
        |_| async { panic!("query hash refresh is separate from authentication") },
        |refresh| {
            refreshed.store(refresh, Ordering::SeqCst);
            std::future::ready(HashMap::from([(
                "canvas".into(),
                if refresh { "new-hash" } else { "old-hash" }.into(),
            )]))
        },
    )
    .await
    .unwrap();
    assert_eq!(value, canvas_reply());
    assert!(refreshed.load(Ordering::SeqCst));
    let requests = api.requests.lock().unwrap();
    assert_eq!(
        requests[1].1["extensions"]["persistedQuery"]["sha256Hash"],
        "new-hash"
    );
}
