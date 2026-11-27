//! Port of v1.8 DesktopManifestDownload: retain the source's audio samples.
use crate::library::DownloadSource;
use futures_util::StreamExt;
use std::{fs, io::Write, path::Path};
use url::Url;

#[derive(Debug)]
struct Plan {
    init: Url,
    media: Vec<Url>,
}
fn iso_seconds(value: &str) -> Option<f64> {
    let pattern =
        regex::Regex::new(r"^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$")
            .ok()?;
    let m = pattern.captures(value)?;
    Some(
        [3600.0, 60.0, 1.0]
            .iter()
            .enumerate()
            .map(|(i, k)| {
                m.get(i + 1)
                    .and_then(|v| v.as_str().parse::<f64>().ok())
                    .unwrap_or(0.0)
                    * k
            })
            .sum(),
    )
}
fn expand(
    template: &str,
    id: &str,
    bandwidth: &str,
    number: u64,
    time: u64,
) -> Result<String, String> {
    let escaped = template.replace("$$", "\u{1}");
    let pattern =
        regex::Regex::new(r"\$(RepresentationID|Bandwidth|Number|Time)(?:%0(\d+)d)?\$").unwrap();
    let text = pattern
        .replace_all(&escaped, |m: &regex::Captures<'_>| {
            let value = match &m[1] {
                "RepresentationID" => id.to_string(),
                "Bandwidth" => bandwidth.to_string(),
                "Time" => time.to_string(),
                _ => number.to_string(),
            };
            let width = m
                .get(2)
                .and_then(|n| n.as_str().parse::<usize>().ok())
                .unwrap_or(0)
                .min(16);
            format!("{value:0>width$}")
        })
        .replace('\u{1}', "$");
    if text.contains('$') && !template.contains("$$") {
        return Err("Unsupported DASH URL template".into());
    }
    Ok(text)
}
fn dash(body: &str, base: &Url) -> Result<Plan, String> {
    let document = roxmltree::Document::parse(body).map_err(|e| e.to_string())?;
    if document
        .descendants()
        .any(|n| n.has_tag_name("ContentProtection"))
    {
        return Err("Encrypted DASH cannot be downloaded".into());
    }
    if document
        .descendants()
        .filter(|n| n.has_tag_name("Period"))
        .count()
        > 1
    {
        return Err("Multi-period DASH cannot be downloaded".into());
    }
    let repr = document
        .descendants()
        .filter(|n| n.has_tag_name("Representation"))
        .filter(|n| {
            !n.ancestors().any(|a| {
                a.attribute("contentType") == Some("video")
                    || a.attribute("mimeType")
                        .is_some_and(|s| s.starts_with("video/"))
            })
        })
        .max_by_key(|n| {
            let codec = n
                .attribute("codecs")
                .or_else(|| n.parent().and_then(|p| p.attribute("codecs")))
                .unwrap_or("")
                .to_lowercase();
            (
                codec.contains("flac") || codec.contains("alac"),
                n.attribute("bandwidth")
                    .and_then(|s| s.parse::<u64>().ok())
                    .unwrap_or(0),
            )
        })
        .ok_or("DASH has no audio rendition")?;
    let mut root = base.clone();
    let chain: Vec<_> = repr.ancestors().filter(|n| n.is_element()).collect();
    for node in chain.iter().rev() {
        if let Some(text) = node
            .children()
            .find(|n| n.has_tag_name("BaseURL"))
            .and_then(|n| n.text())
        {
            root = root.join(text.trim()).map_err(|e| e.to_string())?;
        }
    }
    let template = repr
        .ancestors()
        .find_map(|n| n.children().find(|c| c.has_tag_name("SegmentTemplate")))
        .ok_or("DASH has no segment template")?;
    let init = template
        .attribute("initialization")
        .ok_or("DASH has no initialization segment")?;
    let media = template
        .attribute("media")
        .ok_or("DASH has no media template")?;
    let scale = template
        .attribute("timescale")
        .and_then(|s| s.parse::<u64>().ok())
        .filter(|n| *n > 0)
        .unwrap_or(1);
    let start = template
        .attribute("startNumber")
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(1);
    let mut entries = Vec::new();
    let mut clock = 0_u64;
    if let Some(timeline) = template
        .children()
        .find(|n| n.has_tag_name("SegmentTimeline"))
    {
        for s in timeline.children().filter(|n| n.has_tag_name("S")) {
            let duration = s
                .attribute("d")
                .and_then(|s| s.parse::<u64>().ok())
                .filter(|n| *n > 0)
                .ok_or("Invalid DASH segment duration")?;
            clock = s
                .attribute("t")
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(clock);
            let repeats = s
                .attribute("r")
                .unwrap_or("0")
                .parse::<i64>()
                .map_err(|_| "Invalid DASH repeat")?;
            if repeats < 0 {
                return Err("Open-ended DASH timelines cannot be downloaded".into());
            }
            for _ in 0..=repeats {
                if entries.len() >= 20_000 {
                    return Err("DASH has too many segments".into());
                }
                entries.push(clock);
                clock = clock
                    .checked_add(duration)
                    .ok_or("DASH duration overflow")?;
            }
        }
    } else {
        let duration = template
            .attribute("duration")
            .and_then(|s| s.parse::<u64>().ok())
            .filter(|n| *n > 0)
            .ok_or("DASH has no timeline or duration")?;
        let seconds = document
            .root_element()
            .attribute("mediaPresentationDuration")
            .and_then(iso_seconds)
            .ok_or("DASH states no duration")?;
        let count = (seconds * scale as f64 / duration as f64).ceil() as usize;
        if count > 20_000 {
            return Err("DASH has too many segments".into());
        }
        entries = (0..count).map(|i| i as u64 * duration).collect();
    }
    let id = repr.attribute("id").unwrap_or("");
    let bandwidth = repr.attribute("bandwidth").unwrap_or("0");
    let initialization = root
        .join(&expand(init, id, bandwidth, start, 0)?)
        .map_err(|e| e.to_string())?;
    let urls = entries
        .into_iter()
        .enumerate()
        .map(|(i, t)| {
            root.join(&expand(media, id, bandwidth, start + i as u64, t)?)
                .map_err(|e| e.to_string())
        })
        .collect::<Result<Vec<_>, String>>()?;
    if urls.is_empty() {
        return Err("The manifest contains no audio".into());
    }
    Ok(Plan {
        init: initialization,
        media: urls,
    })
}
fn hls(body: &str, base: &Url) -> Result<Plan, String> {
    if !body.trim_start().starts_with("#EXTM3U") {
        return Err("Invalid HLS playlist".into());
    }
    for line in body.lines().filter(|s| s.starts_with("#EXT-X-KEY:")) {
        if !line.contains("METHOD=NONE") {
            return Err("Encrypted HLS cannot be downloaded".into());
        }
    }
    let regex = regex::Regex::new(r#"URI="([^"]+)""#).unwrap();
    let init = body
        .lines()
        .find(|s| s.starts_with("#EXT-X-MAP:"))
        .and_then(|l| regex.captures(l))
        .and_then(|m| m.get(1))
        .ok_or("HLS has no fMP4 initialization segment")?;
    if body.contains("#EXT-X-BYTERANGE") {
        return Err("Byte-range HLS downloads are not supported".into());
    }
    let media = body
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.starts_with('#'))
        .map(|s| base.join(s).map_err(|e| e.to_string()))
        .collect::<Result<Vec<_>, String>>()?;
    if media.is_empty() || media.len() > 20_000 {
        return Err("Invalid HLS segment count".into());
    }
    Ok(Plan {
        init: base.join(init.as_str()).map_err(|e| e.to_string())?,
        media,
    })
}
fn format_reqwest_error(err: &reqwest::Error) -> String {
    use std::error::Error;
    let mut parts = vec![err.to_string()];
    let mut source = err.source();
    while let Some(cause) = source {
        let text = cause.to_string();
        if !text.is_empty() && !parts.last().is_some_and(|prev| prev.contains(&text)) {
            parts.push(text);
        }
        source = cause.source();
    }
    parts.join(": ")
}
fn is_retryable_reqwest(err: &reqwest::Error) -> bool {
    err.is_decode() || err.is_body() || err.is_timeout() || err.is_connect() || err.is_request()
}
async fn fetch_once(
    client: &reqwest::Client,
    source: &DownloadSource,
    url: &Url,
    close_connection: bool,
) -> Result<(Vec<u8>, Url), (String, bool)> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err(("Manifest segments require HTTP".into(), false));
    }
    let mut req = client.get(url.clone());
    for (k, v) in &source.headers {
        if matches!(
            k.to_ascii_lowercase().as_str(),
            "accept-encoding" | "host" | "content-length"
        ) {
            continue;
        }
        req = req.header(k, v);
    }
    if close_connection {
        req = req.header(reqwest::header::CONNECTION, "close");
    }
    let response = tokio::time::timeout(std::time::Duration::from_secs(30), req.send())
        .await
        .map_err(|_| ("Segment request timed out".to_string(), true))?
        .map_err(|e| (format_reqwest_error(&e), is_retryable_reqwest(&e)))?;
    let status = response.status();
    if !status.is_success() {
        let retryable = status.as_u16() == 429 || status.is_server_error();
        return Err((format!("Segment HTTP {status}"), retryable));
    }
    let url = response.url().clone();
    let mut bytes = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(part) = tokio::time::timeout(std::time::Duration::from_secs(30), stream.next())
        .await
        .map_err(|_| ("Segment stream timed out".to_string(), true))?
    {
        let part = part.map_err(|e| (format_reqwest_error(&e), is_retryable_reqwest(&e)))?;
        if bytes.len() + part.len() > 64 * 1024 * 1024 {
            return Err(("A manifest segment exceeds 64 MB".into(), false));
        }
        bytes.extend_from_slice(&part);
    }
    Ok((bytes, url))
}
async fn fetch(
    client: &reqwest::Client,
    source: &DownloadSource,
    url: &Url,
) -> Result<(Vec<u8>, Url), String> {
    let mut last_error = String::new();
    for attempt in 0..3 {
        match fetch_once(client, source, url, attempt > 0).await {
            Ok(ok) => return Ok(ok),
            Err((err, retryable)) => {
                last_error = err;
                if !retryable || attempt == 2 {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(250 * (attempt + 1) as u64)).await;
            }
        }
    }
    Err(last_error)
}
pub async fn save(
    client: &reqwest::Client,
    source: &DownloadSource,
    output: &Path,
    dir: &Path,
    id: &str,
    progress: impl Fn(u64, Option<u64>),
) -> Result<String, String> {
    let (mut text, mut base) = fetch(
        client,
        source,
        &Url::parse(&source.url).map_err(|e| e.to_string())?,
    )
    .await?;
    let mut plan = None;
    for _ in 0..4 {
        let body = std::str::from_utf8(&text).map_err(|_| "The manifest is not text")?;
        if body.trim_start().starts_with("#EXTM3U") {
            if body.contains("#EXT-X-STREAM-INF:") {
                let lines: Vec<_> = body.lines().collect();
                let best = lines
                    .iter()
                    .enumerate()
                    .filter(|(_, l)| l.starts_with("#EXT-X-STREAM-INF:"))
                    .filter_map(|(i, l)| {
                        let bandwidth = regex::Regex::new(r"BANDWIDTH=(\d+)")
                            .ok()?
                            .captures(l)?
                            .get(1)?
                            .as_str()
                            .parse::<u64>()
                            .ok()?;
                        let next = lines[i + 1..]
                            .iter()
                            .find(|s| !s.trim().is_empty() && !s.starts_with('#'))?;
                        Some((bandwidth, (*next).to_string()))
                    })
                    .max_by_key(|v| v.0)
                    .ok_or("HLS master has no renditions")?;
                let next = base.join(&best.1).map_err(|e| e.to_string())?;
                (text, base) = fetch(client, source, &next).await?;
                continue;
            }
            plan = Some(hls(body, &base)?);
        } else {
            plan = Some(dash(body, &base)?);
        }
        break;
    }
    let plan = plan.ok_or("Too many nested playlists")?;
    let (init, _) = fetch(client, source, &plan.init).await?;
    let temp = dir.join(format!("{id}.segments"));
    fs::create_dir_all(&temp).map_err(|e| e.to_string())?;
    let mut files = Vec::new();
    let mut done = init.len() as u64;
    for (i, url) in plan.media.iter().enumerate() {
        let (bytes, _) = fetch(client, source, url).await?;
        done += bytes.len() as u64;
        if done > 4 * 1024 * 1024 * 1024 {
            return Err("The download exceeds 4 GB".into());
        }
        let path = temp.join(format!("{i}.segment"));
        fs::write(&path, &bytes).map_err(|e| e.to_string())?;
        files.push(path);
        progress(done, None);
    }
    let track = mp4_track(&init).ok_or("The manifest has no readable audio track")?;
    let flac = flac_metadata(&init);
    let ext = if flac.is_ok() { "flac" } else { "m4a" };
    let mut sink = fs::File::create(output).map_err(|e| e.to_string())?;
    if let Ok(mut blocks) = flac {
        let mut ticks = 0_u64;
        let frame_path = temp.join("frames.audio");
        let mut frames = fs::File::create(&frame_path).map_err(|e| e.to_string())?;
        for path in &files {
            let data = fs::read(path).map_err(|e| e.to_string())?;
            for moof in boxes(&data, 0, data.len())
                .into_iter()
                .filter(|b| b.kind == *b"moof")
            {
                for sample in samples(&data, moof, &track).ok_or("Unreadable FLAC fragment")? {
                    frames
                        .write_all(&data[sample.offset..sample.offset + sample.size])
                        .map_err(|e| e.to_string())?;
                    ticks += sample.duration as u64;
                }
            }
        }
        frames.flush().map_err(|e| e.to_string())?;
        drop(frames);
        if ticks == 0 || track.scale == 0 {
            return Err("The manifest contains no audio samples".into());
        }
        let info = &mut blocks[0].1;
        let rate = ((info[10] as u64) << 12) | ((info[11] as u64) << 4) | ((info[12] as u64) >> 4);
        let total = ticks.saturating_mul(rate) / track.scale as u64;
        if total > 0xfffffffff {
            return Err("FLAC sample count overflow".into());
        }
        info[13] = (info[13] & 0xf0) | ((total >> 32) as u8 & 0x0f);
        info[14..18].copy_from_slice(&(total as u32).to_be_bytes());
        sink.write_all(b"fLaC").map_err(|e| e.to_string())?;
        let len = blocks.len();
        for (i, (kind, body)) in blocks.iter().enumerate() {
            sink.write_all(&[
                kind | if i + 1 == len { 0x80 } else { 0 },
                (body.len() >> 16) as u8,
                (body.len() >> 8) as u8,
                body.len() as u8,
            ])
            .map_err(|e| e.to_string())?;
            sink.write_all(body).map_err(|e| e.to_string())?;
        }
        std::io::copy(
            &mut fs::File::open(&frame_path).map_err(|e| e.to_string())?,
            &mut sink,
        )
        .map_err(|e| e.to_string())?;
        let _ = fs::remove_file(frame_path);
    } else {
        let mut refs = Vec::new();
        for path in &files {
            let bytes = fs::read(path).map_err(|e| e.to_string())?;
            let cleaned = clean_mp4(&bytes);
            let ticks = boxes(&bytes, 0, bytes.len())
                .into_iter()
                .filter(|b| b.kind == *b"moof")
                .map(|b| {
                    samples(&bytes, b, &track)
                        .map(|v| v.iter().map(|s| s.duration as u64).sum::<u64>())
                        .ok_or("Unreadable MP4 fragment")
                })
                .collect::<Result<Vec<_>, _>>()?
                .into_iter()
                .sum::<u64>();
            refs.push((cleaned.len(), ticks));
        }
        let index = sidx(&track, &refs)?;
        sink.write_all(&clean_mp4(&init))
            .map_err(|e| e.to_string())?;
        sink.write_all(&index).map_err(|e| e.to_string())?;
        for path in &files {
            let bytes = fs::read(path).map_err(|e| e.to_string())?;
            sink.write_all(&clean_mp4(&bytes))
                .map_err(|e| e.to_string())?;
        }
    }
    sink.flush().map_err(|e| e.to_string())?;
    for path in files {
        let _ = fs::remove_file(path);
    }
    let _ = fs::remove_dir(temp);
    Ok(ext.into())
}

#[derive(Clone, Copy)]
struct BoxInfo {
    offset: usize,
    content: usize,
    end: usize,
    kind: [u8; 4],
}
fn n32(b: &[u8], p: usize) -> Option<u32> {
    Some(u32::from_be_bytes(
        b.get(p..p.checked_add(4)?)?.try_into().ok()?,
    ))
}
fn boxes(b: &[u8], start: usize, end: usize) -> Vec<BoxInfo> {
    let mut result = Vec::new();
    let mut p = start;
    let end = end.min(b.len());
    while p.checked_add(8).is_some_and(|n| n <= end) {
        let Some(size) = n32(b, p) else { break };
        let (mut size, mut header) = (size as usize, 8);
        if size == 1 {
            let Some(raw) = b.get(p + 8..p + 16) else {
                break;
            };
            let Ok(raw) = <[u8; 8]>::try_from(raw) else {
                break;
            };
            let Ok(n) = usize::try_from(u64::from_be_bytes(raw)) else {
                break;
            };
            size = n;
            header = 16;
        } else if size == 0 {
            size = end - p;
        }
        if size < header || p.checked_add(size).is_none_or(|n| n > end) {
            break;
        }
        result.push(BoxInfo {
            offset: p,
            content: p + header,
            end: p + size,
            kind: b[p + 4..p + 8].try_into().unwrap(),
        });
        p += size;
    }
    result
}
fn find(b: &[u8], path: &[[u8; 4]]) -> Option<BoxInfo> {
    let mut scope = (0, b.len());
    let mut last = None;
    for kind in path {
        let item = boxes(b, scope.0, scope.1)
            .into_iter()
            .find(|v| v.kind == *kind)?;
        scope = (item.content, item.end);
        last = Some(item);
    }
    last
}
struct Track {
    id: u32,
    scale: u32,
    duration: u32,
    size: u32,
}
fn mp4_track(b: &[u8]) -> Option<Track> {
    let tkhd = find(b, &[*b"moov", *b"trak", *b"tkhd"])?;
    let mdhd = find(b, &[*b"moov", *b"trak", *b"mdia", *b"mdhd"])?;
    let id = n32(
        b,
        tkhd.content + if *b.get(tkhd.content)? == 1 { 20 } else { 12 },
    )?;
    let scale = n32(
        b,
        mdhd.content + if *b.get(mdhd.content)? == 1 { 20 } else { 12 },
    )?;
    let trex = find(b, &[*b"moov", *b"mvex"]).and_then(|v| {
        boxes(b, v.content, v.end)
            .into_iter()
            .find(|v| v.kind == *b"trex" && n32(b, v.content + 4) == Some(id))
    });
    Some(Track {
        id,
        scale,
        duration: trex.and_then(|v| n32(b, v.content + 12)).unwrap_or(0),
        size: trex.and_then(|v| n32(b, v.content + 16)).unwrap_or(0),
    })
}
struct Sample {
    offset: usize,
    size: usize,
    duration: u32,
}
fn samples(b: &[u8], moof: BoxInfo, track: &Track) -> Option<Vec<Sample>> {
    let mut result = Vec::new();
    for traf in boxes(b, moof.content, moof.end)
        .into_iter()
        .filter(|v| v.kind == *b"traf")
    {
        let parts = boxes(b, traf.content, traf.end);
        let tfhd = parts.iter().find(|v| v.kind == *b"tfhd")?;
        if n32(b, tfhd.content + 4)? != track.id {
            continue;
        }
        let flags = n32(b, tfhd.content)? & 0xffffff;
        if flags & 1 != 0 {
            return None;
        }
        let mut p = tfhd.content + 8;
        if flags & 2 != 0 {
            p += 4;
        }
        let duration = if flags & 8 != 0 {
            let v = n32(b, p)?;
            p += 4;
            v
        } else {
            track.duration
        };
        let size = if flags & 16 != 0 {
            n32(b, p)?
        } else {
            track.size
        };
        let mut cursor = boxes(b, moof.end, b.len())
            .into_iter()
            .find(|v| v.kind == *b"mdat")?
            .content;
        for trun in parts.iter().filter(|v| v.kind == *b"trun") {
            let flags = n32(b, trun.content)? & 0xffffff;
            let count = n32(b, trun.content + 4)? as usize;
            if count > 1_000_000 {
                return None;
            }
            let mut q = trun.content + 8;
            if flags & 1 != 0 {
                let offset = n32(b, q)? as i32 as i64;
                cursor = usize::try_from(moof.offset as i64 + offset).ok()?;
                q += 4;
            }
            if flags & 4 != 0 {
                q += 4;
            }
            for _ in 0..count {
                let duration = if flags & 0x100 != 0 {
                    let v = n32(b, q)?;
                    q += 4;
                    v
                } else {
                    duration
                };
                let size = if flags & 0x200 != 0 {
                    let v = n32(b, q)?;
                    q += 4;
                    v
                } else {
                    size
                } as usize;
                if flags & 0x400 != 0 {
                    q += 4;
                }
                if flags & 0x800 != 0 {
                    q += 4;
                }
                if size == 0 || q > trun.end || cursor.checked_add(size).is_none_or(|n| n > b.len())
                {
                    return None;
                }
                result.push(Sample {
                    offset: cursor,
                    size,
                    duration,
                });
                cursor += size;
            }
        }
    }
    Some(result)
}
fn flac_metadata(b: &[u8]) -> Result<Vec<(u8, Vec<u8>)>, String> {
    let stsd = find(
        b,
        &[*b"moov", *b"trak", *b"mdia", *b"minf", *b"stbl", *b"stsd"],
    )
    .ok_or("No FLAC sample description")?;
    let entry = boxes(b, stsd.content + 8, stsd.end)
        .into_iter()
        .next()
        .ok_or("No sample entry")?;
    if entry.kind != *b"fLaC" {
        return Err("Not FLAC".into());
    }
    let dfla = boxes(b, entry.content + 28, entry.end)
        .into_iter()
        .find(|v| v.kind == *b"dfLa")
        .ok_or("No dfLa metadata")?;
    let payload = b.get(dfla.content + 4..dfla.end).ok_or("Invalid dfLa")?;
    let mut blocks = Vec::new();
    let mut p = 0;
    while p + 4 <= payload.len() {
        let kind = payload[p] & 0x7f;
        let length = ((payload[p + 1] as usize) << 16)
            | ((payload[p + 2] as usize) << 8)
            | payload[p + 3] as usize;
        let body = payload
            .get(p + 4..p + 4 + length)
            .ok_or("Truncated FLAC metadata")?
            .to_vec();
        blocks.push((kind, body));
        let last = payload[p] & 0x80 != 0;
        p += 4 + length;
        if last {
            break;
        }
    }
    if !blocks
        .first()
        .is_some_and(|(kind, b)| *kind == 0 && b.len() == 34)
    {
        return Err("FLAC has no STREAMINFO".into());
    }
    Ok(blocks)
}
fn clean_mp4(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    for b in boxes(bytes, 0, bytes.len()) {
        if b.kind != *b"styp" && b.kind != *b"sidx" {
            out.extend_from_slice(&bytes[b.offset..b.end]);
        }
    }
    out
}
fn sidx(track: &Track, refs: &[(usize, u64)]) -> Result<Vec<u8>, String> {
    if refs.is_empty() || refs.len() > 65535 || track.scale == 0 {
        return Err("Invalid MP4 segment index".into());
    }
    let mut out = vec![0; 40 + 12 * refs.len()];
    let len = out.len() as u32;
    out[..4].copy_from_slice(&len.to_be_bytes());
    out[4..8].copy_from_slice(b"sidx");
    out[8] = 1;
    out[12..16].copy_from_slice(&track.id.to_be_bytes());
    out[16..20].copy_from_slice(&track.scale.to_be_bytes());
    out[38..40].copy_from_slice(&(refs.len() as u16).to_be_bytes());
    for (i, (size, duration)) in refs.iter().enumerate() {
        if *size > 0x7fffffff || *duration > u32::MAX as u64 {
            return Err("MP4 segment index overflow".into());
        }
        let p = 40 + 12 * i;
        out[p..p + 4].copy_from_slice(&(*size as u32).to_be_bytes());
        out[p + 4..p + 8].copy_from_slice(&(*duration as u32).to_be_bytes());
        out[p + 8..p + 12].copy_from_slice(&0x90000000_u32.to_be_bytes());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dash_prefers_lossless_and_handles_number_padding() {
        let body = r#"<MPD mediaPresentationDuration="PT4S"><Period><AdaptationSet><Representation id="aac" bandwidth="200000"><SegmentTemplate initialization="a-init" media="a-$Number$" duration="2"/></Representation><Representation id="hi" codecs="flac" bandwidth="100000"><SegmentTemplate initialization="init-$RepresentationID$" media="s-$Number%05d$" duration="2"/></Representation></AdaptationSet></Period></MPD>"#;
        let plan = dash(
            body,
            &Url::parse("https://audio.test/album/index.mpd").unwrap(),
        )
        .unwrap();
        assert_eq!(plan.init.as_str(), "https://audio.test/album/init-hi");
        assert_eq!(plan.media.len(), 2);
        assert!(plan.media[0].path().ends_with("s-00001"));
    }
    #[test]
    fn encrypted_manifests_are_rejected() {
        assert!(dash(
            "<MPD><ContentProtection/></MPD>",
            &Url::parse("https://a.test/a").unwrap()
        )
        .is_err());
        assert!(hls(
            "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128\n#EXT-X-MAP:URI=\"a\"\nb",
            &Url::parse("https://a.test/a").unwrap()
        )
        .is_err());
    }
    #[test]
    fn corrupt_boxes_do_not_escape_the_buffer() {
        assert!(boxes(&[0xff; 8], 0, 8).is_empty());
        assert!(flac_metadata(b"not mp4").is_err());
    }
    #[test]
    fn index_is_seekable_and_has_correct_reference_size() {
        let bytes = sidx(
            &Track {
                id: 1,
                scale: 48000,
                duration: 0,
                size: 0,
            },
            &[(100, 96000)],
        )
        .unwrap();
        assert_eq!(&bytes[4..8], b"sidx");
        assert_eq!(n32(&bytes, 40), Some(100));
        assert_eq!(n32(&bytes, 44), Some(96000));
    }
}

#[cfg(test)]
mod real_fragment_tests {
    use super::*;
    use std::{
        collections::HashMap,
        io::{Read, Write},
        net::TcpListener,
    };
    #[test]
    fn real_flac_and_aac_manifests_produce_seekable_audio() {
        for manifest in ["flac.mpd", "aac.mpd"] {
            let root = std::env::temp_dir()
                .join(format!("bitchord-manifest-test-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&root).unwrap();
            let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let port = listener.local_addr().unwrap().port();
            let count = if manifest == "flac.mpd" { 5 } else { 6 };
            let server = std::thread::spawn(move || {
                for _ in 0..count {
                    let (mut connection, _) = listener.accept().unwrap();
                    let mut buffer = [0; 4096];
                    let n = connection.read(&mut buffer).unwrap();
                    let request = String::from_utf8_lossy(&buffer[..n]);
                    let path = request
                        .split_whitespace()
                        .nth(1)
                        .unwrap()
                        .trim_start_matches('/');
                    let bytes = fs::read(fixtures.join(path)).unwrap();
                    write!(
                        connection,
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        bytes.len()
                    )
                    .unwrap();
                    connection.write_all(&bytes).unwrap();
                }
            });
            let source = DownloadSource {
                url: format!("http://127.0.0.1:{port}/{manifest}"),
                source_name: None,
                source_id: None,
                headers: HashMap::new(),
                codec: None,
                mime_type: None,
                manifest: Some("dash".into()),
                range_query: false,
                total_bytes: None,
            };
            let output = root.join("download.part");
            let runtime = tokio::runtime::Runtime::new().unwrap();
            let ext = runtime
                .block_on(save(
                    &reqwest::Client::new(),
                    &source,
                    &output,
                    &root,
                    "fixture",
                    |_, _| {},
                ))
                .unwrap();
            server.join().unwrap();
            let bytes = fs::read(&output).unwrap();
            assert!(bytes.len() > 1000);
            if manifest == "flac.mpd" {
                assert_eq!(ext, "flac");
                assert!(bytes.starts_with(b"fLaC"));
                let original = fs::read(
                    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/sample.flac"),
                )
                .unwrap();
                fn frames(b: &[u8]) -> &[u8] {
                    let mut p = 4;
                    loop {
                        let last = b[p] & 128 != 0;
                        let n = ((b[p + 1] as usize) << 16)
                            | ((b[p + 2] as usize) << 8)
                            | b[p + 3] as usize;
                        p += 4 + n;
                        if last {
                            return &b[p..];
                        }
                    }
                }
                assert_eq!(frames(&bytes), frames(&original));
            } else {
                assert_eq!(ext, "m4a");
                assert!(boxes(&bytes, 0, bytes.len())
                    .iter()
                    .any(|b| b.kind == *b"sidx"));
            }
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn fetch_retries_when_server_drops_body_mid_stream() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            for attempt in 0..2 {
                let (mut connection, _) = listener.accept().unwrap();
                let mut buffer = [0; 4096];
                let _ = connection.read(&mut buffer).unwrap();
                if attempt == 0 {
                    // Claim 100 bytes but close after 5 to trigger a reqwest body decode error.
                    let _ = write!(
                        connection,
                        "HTTP/1.1 200 OK\r\nContent-Length: 100\r\nConnection: close\r\n\r\nhello"
                    );
                } else {
                    let _ = write!(
                        connection,
                        "HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nworld"
                    );
                }
            }
        });
        let source = DownloadSource {
            url: format!("http://127.0.0.1:{port}/segment"),
            source_name: None,
            source_id: None,
            headers: HashMap::new(),
            codec: None,
            mime_type: None,
            manifest: None,
            range_query: false,
            total_bytes: None,
        };
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let (bytes, _) = runtime
            .block_on(fetch(
                &reqwest::Client::new(),
                &source,
                &Url::parse(&source.url).unwrap(),
            ))
            .unwrap();
        server.join().unwrap();
        assert_eq!(bytes, b"world");
    }
}
