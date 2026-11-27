//! Local Rich Presence, ported from the previous desktop client's named-pipe route.
use serde::Serialize;
use serde_json::{json, Value};
use std::time::{Duration, Instant};
#[cfg(windows)]
use tokio::net::windows::named_pipe::{ClientOptions, NamedPipeClient};
#[cfg(unix)]
use tokio::net::UnixStream as NamedPipeClient;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::Mutex,
    time::timeout,
};

const APPLICATION_ID: &str = "1543679166967193620";
const MAX_FRAME: usize = 64 * 1024;
#[derive(Default)]
pub struct DiscordService(Mutex<Connection>);
#[derive(Default)]
struct Connection {
    #[cfg(any(windows, unix))]
    pipe: Option<NamedPipeClient>,
    user: Option<DiscordUser>,
    last_miss: Option<Instant>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordUser {
    pub id: String,
    pub username: String,
    pub name: String,
    pub avatar_url: Option<String>,
}
#[derive(Serialize)]
pub struct DiscordStatus {
    connected: bool,
    problem: Option<String>,
    user: Option<DiscordUser>,
}

fn parse_ready_user(reply: &Value) -> Option<DiscordUser> {
    let user = reply["data"].get("user").filter(|v| v.is_object())?;
    let username = user["username"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_owned();
    let id = user["id"]
        .as_str()
        .map(str::trim)
        .unwrap_or_default()
        .to_owned();
    let name = user["global_name"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| username.clone());
    let avatar_url = if let Some(avatar) = user["avatar"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .filter(|_| !id.is_empty())
    {
        let ext = if avatar.starts_with("a_") {
            "gif"
        } else {
            "png"
        };
        Some(format!(
            "https://cdn.discordapp.com/avatars/{id}/{avatar}.{ext}?size=128"
        ))
    } else if !id.is_empty() {
        let discrim = user["discriminator"].as_str().unwrap_or_default().trim();
        let index = if discrim.is_empty() || discrim == "0" {
            (id.parse::<u64>().unwrap_or(0) >> 22) % 6
        } else {
            discrim.parse::<u64>().unwrap_or(0) % 5
        };
        Some(format!(
            "https://cdn.discordapp.com/embed/avatars/{index}.png"
        ))
    } else {
        None
    };
    Some(DiscordUser {
        id,
        username,
        name,
        avatar_url,
    })
}

fn frame(opcode: u32, value: &Value) -> Result<Vec<u8>, String> {
    let bytes = serde_json::to_vec(value).map_err(|e| e.to_string())?;
    if bytes.len() > MAX_FRAME {
        return Err("Discord activity is too large".into());
    }
    let mut out = Vec::with_capacity(bytes.len() + 8);
    out.extend(opcode.to_le_bytes());
    out.extend((bytes.len() as u32).to_le_bytes());
    out.extend(bytes);
    Ok(out)
}
fn activity_payload(activity: Option<Value>, nonce: &str) -> Result<Value, String> {
    let activity = match activity {
        Some(Value::Object(mut object)) => {
            object.retain(|key, _| {
                matches!(
                    key.as_str(),
                    "type"
                        | "details"
                        | "state"
                        | "status_display_type"
                        | "timestamps"
                        | "assets"
                        | "buttons"
                )
            });
            // Native RPC uses Discord's registered application name and icon.
            object.insert("name".into(), json!("BitChord"));
            Value::Object(object)
        }
        Some(_) => return Err("Invalid Discord activity".into()),
        None => Value::Null,
    };
    Ok(
        json!({"cmd":"SET_ACTIVITY","args":{"pid":std::process::id(),"activity":activity},"nonce":nonce}),
    )
}

#[cfg(any(windows, unix))]
async fn write(pipe: &mut NamedPipeClient, opcode: u32, value: &Value) -> Result<(), String> {
    pipe.write_all(&frame(opcode, value)?)
        .await
        .map_err(|e| e.to_string())
}
#[cfg(any(windows, unix))]
async fn read(pipe: &mut NamedPipeClient) -> Result<(u32, Value), String> {
    let mut header = [0; 8];
    pipe.read_exact(&mut header)
        .await
        .map_err(|e| e.to_string())?;
    let opcode = u32::from_le_bytes(header[..4].try_into().unwrap());
    let size = u32::from_le_bytes(header[4..].try_into().unwrap()) as usize;
    if size > MAX_FRAME {
        return Err("Discord returned an oversized frame".into());
    }
    let mut body = vec![0; size];
    pipe.read_exact(&mut body)
        .await
        .map_err(|e| e.to_string())?;
    Ok((
        opcode,
        serde_json::from_slice(&body).map_err(|e| e.to_string())?,
    ))
}
#[cfg(any(windows, unix))]
async fn handshake(pipe: &mut NamedPipeClient) -> Result<Option<DiscordUser>, String> {
    write(pipe, 0, &json!({"v":1,"client_id":APPLICATION_ID})).await?;
    let (op, reply) = read(pipe).await?;
    if op != 1 || reply["evt"] != "READY" {
        return Err("Discord did not accept BitChord's application".into());
    }
    Ok(parse_ready_user(&reply))
}
#[cfg(windows)]
async fn connect() -> Result<(NamedPipeClient, Option<DiscordUser>), String> {
    for n in 0..10 {
        if let Ok(mut pipe) = ClientOptions::new().open(format!(r"\\.\pipe\discord-ipc-{n}")) {
            if let Ok(Ok(user)) = timeout(Duration::from_millis(600), handshake(&mut pipe)).await {
                return Ok((pipe, user));
            }
        }
    }
    Err("Open the Discord desktop app to connect Rich Presence".into())
}
#[cfg(unix)]
async fn connect() -> Result<(NamedPipeClient, Option<DiscordUser>), String> {
    let mut roots: Vec<std::path::PathBuf> = ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"]
        .iter()
        .filter_map(std::env::var_os)
        .map(Into::into)
        .collect();
    roots.push(std::env::temp_dir());
    roots.push("/tmp".into());
    for root in roots {
        for sub in [
            "",
            "app/com.discordapp.Discord",
            "snap.discord",
            ".flatpak/com.discordapp.Discord/xdg-run",
        ] {
            for n in 0..10 {
                let path = root.join(sub).join(format!("discord-ipc-{n}"));
                if let Ok(mut pipe) = NamedPipeClient::connect(path).await {
                    if let Ok(Ok(user)) =
                        timeout(Duration::from_millis(600), handshake(&mut pipe)).await
                    {
                        return Ok((pipe, user));
                    }
                }
            }
        }
    }
    Err("Open the Discord desktop app to connect Rich Presence".into())
}
#[cfg(any(windows, unix))]
async fn push(pipe: &mut NamedPipeClient, activity: Option<Value>) -> Result<(), String> {
    let nonce = uuid::Uuid::new_v4().to_string();
    write(pipe, 1, &activity_payload(activity, &nonce)?).await?;
    // Drain events and answer pings; a successful write alone is not an acknowledgement.
    loop {
        let (op, reply) = read(pipe).await?;
        match op {
            2 => return Err("Discord closed the connection".into()),
            3 => {
                write(pipe, 4, &reply).await?;
            }
            1 if reply["nonce"] == nonce => {
                if reply["evt"] == "ERROR" {
                    return Err(reply["data"]["message"]
                        .as_str()
                        .unwrap_or("Discord rejected the activity")
                        .into());
                }
                return Ok(());
            }
            _ => {}
        }
    }
}

#[tauri::command]
pub async fn desktop_discord(
    window: tauri::WebviewWindow,
    service: tauri::State<'_, DiscordService>,
    activity: Option<Value>,
    probe: bool,
) -> Result<DiscordStatus, String> {
    super::verify_main(&window)?;
    if std::env::args().any(|arg| arg == "--smoke-test") {
        return Ok(DiscordStatus {
            connected: false,
            problem: Some("Rich Presence is disabled in the isolated test profile".into()),
            user: None,
        });
    }
    if let Some(ref activity) = activity {
        frame(1, activity)?;
    }
    let mut connection = service.0.lock().await;
    #[cfg(any(windows, unix))]
    {
        if connection.pipe.is_none() {
            if !probe
                && connection
                    .last_miss
                    .is_some_and(|at| at.elapsed() < Duration::from_secs(10))
            {
                return Ok(DiscordStatus {
                    connected: false,
                    problem: Some("Waiting for Discord desktop".into()),
                    user: None,
                });
            }
            match timeout(Duration::from_secs(4), connect()).await {
                Ok(Ok((pipe, user))) => {
                    connection.pipe = Some(pipe);
                    connection.user = user;
                    connection.last_miss = None;
                }
                result => {
                    connection.user = None;
                    connection.last_miss = Some(Instant::now());
                    let message = match result {
                        Ok(Err(e)) => e,
                        _ => "Discord did not answer in time".into(),
                    };
                    return Ok(DiscordStatus {
                        connected: false,
                        problem: Some(message),
                        user: None,
                    });
                }
            }
        }
        if !probe {
            let result = timeout(
                Duration::from_secs(2),
                push(connection.pipe.as_mut().unwrap(), activity),
            )
            .await;
            if !matches!(result, Ok(Ok(()))) {
                connection.pipe = None;
                connection.user = None;
                connection.last_miss = Some(Instant::now());
                let message = match result {
                    Ok(Err(e)) => e,
                    _ => "Discord did not acknowledge the update".into(),
                };
                return Ok(DiscordStatus {
                    connected: false,
                    problem: Some(message),
                    user: None,
                });
            }
        }
        Ok(DiscordStatus {
            connected: true,
            problem: None,
            user: connection.user.clone(),
        })
    }
    #[cfg(not(any(windows, unix)))]
    {
        let _ = (&mut connection, activity, probe);
        Ok(DiscordStatus {
            connected: false,
            problem: Some("This platform does not provide desktop IPC".into()),
            user: None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn frames_are_little_endian_and_bounded() {
        let data = frame(1, &json!({"test":true})).unwrap();
        assert_eq!(&data[..4], &1_u32.to_le_bytes());
        assert_eq!(
            u32::from_le_bytes(data[4..8].try_into().unwrap()) as usize,
            data.len() - 8
        );
        assert!(frame(1, &json!("x".repeat(MAX_FRAME))).is_err());
    }
    #[test]
    fn uses_bitchord_and_native_pid() {
        let payload = activity_payload(
            Some(json!({"name":"Metrolist","details":"Song","application_id":"old"})),
            "nonce",
        )
        .unwrap();
        assert_eq!(payload["args"]["activity"]["name"], "BitChord");
        assert!(payload["args"]["activity"].get("application_id").is_none());
        assert_eq!(payload["args"]["pid"], std::process::id());
        assert_eq!(
            activity_payload(None, "clear").unwrap()["args"]["activity"],
            Value::Null
        );
    }
    #[test]
    fn parses_ready_user_avatars() {
        let png = parse_ready_user(&json!({
            "evt": "READY",
            "data": {
                "user": {
                    "id": "1234567890",
                    "username": "listener",
                    "global_name": "Listener Name",
                    "avatar": "hash123"
                }
            }
        }))
        .unwrap();
        assert_eq!(png.name, "Listener Name");
        assert_eq!(png.username, "listener");
        assert_eq!(
            png.avatar_url.as_deref(),
            Some("https://cdn.discordapp.com/avatars/1234567890/hash123.png?size=128")
        );

        let gif = parse_ready_user(&json!({
            "data": {
                "user": {
                    "id": "1234567890",
                    "username": "listener",
                    "avatar": "a_anim123"
                }
            }
        }))
        .unwrap();
        assert_eq!(gif.name, "listener");
        assert_eq!(
            gif.avatar_url.as_deref(),
            Some("https://cdn.discordapp.com/avatars/1234567890/a_anim123.gif?size=128")
        );

        let embed = parse_ready_user(&json!({
            "data": {
                "user": {
                    "id": "4194304",
                    "username": "fallback",
                    "discriminator": "0"
                }
            }
        }))
        .unwrap();
        assert_eq!(
            embed.avatar_url.as_deref(),
            Some("https://cdn.discordapp.com/embed/avatars/1.png")
        );
    }
}

#[cfg(all(test, windows))]
mod pipe_tests {
    use super::*;
    use tokio::net::windows::named_pipe::ServerOptions;
    #[test]
    fn handshake_and_acknowledged_activity_over_a_real_named_pipe() {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        runtime.block_on(async {
            let path = format!(r"\\.\pipe\bitchord-test-{}", uuid::Uuid::new_v4());
            let mut server = ServerOptions::new()
                .first_pipe_instance(true)
                .create(&path)
                .unwrap();
            let task = tokio::spawn(async move {
                server.connect().await.unwrap();
                async fn receive(
                    server: &mut tokio::net::windows::named_pipe::NamedPipeServer,
                ) -> (u32, Value) {
                    let mut header = [0; 8];
                    server.read_exact(&mut header).await.unwrap();
                    let mut body =
                        vec![0; u32::from_le_bytes(header[4..].try_into().unwrap()) as usize];
                    server.read_exact(&mut body).await.unwrap();
                    (
                        u32::from_le_bytes(header[..4].try_into().unwrap()),
                        serde_json::from_slice(&body).unwrap(),
                    )
                }
                let (op, hello) = receive(&mut server).await;
                assert_eq!(op, 0);
                assert_eq!(hello["client_id"], APPLICATION_ID);
                server
                    .write_all(
                        &frame(
                            1,
                            &json!({
                                "evt":"READY",
                                "data": {
                                    "user": {
                                        "id": "42",
                                        "username": "tester",
                                        "global_name": "Test User",
                                        "avatar": "hash"
                                    }
                                }
                            }),
                        )
                        .unwrap(),
                    )
                    .await
                    .unwrap();
                let (op, activity) = receive(&mut server).await;
                assert_eq!(op, 1);
                assert_eq!(activity["args"]["activity"]["name"], "BitChord");
                server
                    .write_all(&frame(3, &json!({"heartbeat":1})).unwrap())
                    .await
                    .unwrap();
                let (pong, _) = receive(&mut server).await;
                assert_eq!(pong, 4);
                server
                    .write_all(
                        &frame(1, &json!({"cmd":"SET_ACTIVITY","nonce":activity["nonce"]}))
                            .unwrap(),
                    )
                    .await
                    .unwrap();
            });
            let mut client = ClientOptions::new().open(path).unwrap();
            let user = timeout(Duration::from_secs(2), handshake(&mut client))
                .await
                .unwrap()
                .unwrap();
            assert_eq!(
                user,
                Some(DiscordUser {
                    id: "42".into(),
                    username: "tester".into(),
                    name: "Test User".into(),
                    avatar_url: Some(
                        "https://cdn.discordapp.com/avatars/42/hash.png?size=128".into()
                    ),
                })
            );
            timeout(
                Duration::from_secs(2),
                push(&mut client, Some(json!({"details":"Fixture"}))),
            )
            .await
            .unwrap()
            .unwrap();
            task.await.unwrap();
        });
    }
}
