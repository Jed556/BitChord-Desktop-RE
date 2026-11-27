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
    last_miss: Option<Instant>,
}
#[derive(Serialize)]
pub struct DiscordStatus {
    connected: bool,
    problem: Option<String>,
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
async fn handshake(pipe: &mut NamedPipeClient) -> Result<(), String> {
    write(pipe, 0, &json!({"v":1,"client_id":APPLICATION_ID})).await?;
    let (op, reply) = read(pipe).await?;
    if op != 1 || reply["evt"] != "READY" {
        return Err("Discord did not accept BitChord's application".into());
    }
    Ok(())
}
#[cfg(windows)]
async fn connect() -> Result<NamedPipeClient, String> {
    for n in 0..10 {
        if let Ok(mut pipe) = ClientOptions::new().open(format!(r"\\.\pipe\discord-ipc-{n}")) {
            if matches!(
                timeout(Duration::from_millis(600), handshake(&mut pipe)).await,
                Ok(Ok(()))
            ) {
                return Ok(pipe);
            }
        }
    }
    Err("Open the Discord desktop app to connect Rich Presence".into())
}
#[cfg(unix)]
async fn connect() -> Result<NamedPipeClient, String> {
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
                    if matches!(
                        timeout(Duration::from_millis(600), handshake(&mut pipe)).await,
                        Ok(Ok(()))
                    ) {
                        return Ok(pipe);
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
                });
            }
            match timeout(Duration::from_secs(4), connect()).await {
                Ok(Ok(pipe)) => {
                    connection.pipe = Some(pipe);
                    connection.last_miss = None;
                }
                result => {
                    connection.last_miss = Some(Instant::now());
                    let message = match result {
                        Ok(Err(e)) => e,
                        _ => "Discord did not answer in time".into(),
                    };
                    return Ok(DiscordStatus {
                        connected: false,
                        problem: Some(message),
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
                connection.last_miss = Some(Instant::now());
                let message = match result {
                    Ok(Err(e)) => e,
                    _ => "Discord did not acknowledge the update".into(),
                };
                return Ok(DiscordStatus {
                    connected: false,
                    problem: Some(message),
                });
            }
        }
        Ok(DiscordStatus {
            connected: true,
            problem: None,
        })
    }
    #[cfg(not(any(windows, unix)))]
    {
        let _ = (&mut connection, activity, probe);
        Ok(DiscordStatus {
            connected: false,
            problem: Some("This platform does not provide desktop IPC".into()),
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
                    .write_all(&frame(1, &json!({"evt":"READY"})).unwrap())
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
            timeout(Duration::from_secs(2), handshake(&mut client))
                .await
                .unwrap()
                .unwrap();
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
