fn read_local_property(key: &str) -> Option<String> {
    for candidate in ["../../local.properties", "../local.properties", "local.properties"] {
        println!("cargo:rerun-if-changed={candidate}");
        if let Ok(contents) = std::fs::read_to_string(candidate) {
            for line in contents.lines() {
                let trimmed = line.trim();
                if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with('!') {
                    continue;
                }
                if let Some((k, v)) = trimmed.split_once('=') {
                    if k.trim() == key {
                        let val = v.trim().trim_matches('"').trim();
                        if !val.is_empty() {
                            return Some(val.to_owned());
                        }
                    }
                }
            }
        }
    }
    None
}

fn main() {
    println!("cargo:rerun-if-env-changed=BITCHORD_UPDATER_PUBLIC_KEY");
    for (prop_key, env_keys) in [
        ("LASTFM_API_KEY", &["LASTFM_API_KEY", "BITCHORD_LASTFM_API_KEY"][..]),
        (
            "LASTFM_SECRET",
            &["LASTFM_SECRET", "BITCHORD_LASTFM_SECRET", "BITCHORD_LASTFM_API_SECRET"][..],
        ),
    ] {
        for env_key in env_keys {
            println!("cargo:rerun-if-env-changed={env_key}");
        }
        let value = read_local_property(prop_key)
            .or_else(|| {
                env_keys.iter().find_map(|k| {
                    std::env::var(k)
                        .ok()
                        .map(|v| v.trim().to_owned())
                        .filter(|v| !v.is_empty())
                })
            })
            .unwrap_or_default();
        println!("cargo:rustc-env={prop_key}={value}");
    }

    let root = "native/automix";
    let mut build = cc::Build::new();
    build.cpp(true).std("c++17").include(root);
    for file in ["audio_analysis.cpp", "tempo_analysis.cpp", "bridge.cpp"] {
        let path = format!("{root}/{file}");
        println!("cargo:rerun-if-changed={path}");
        build.file(path);
    }
    println!("cargo:rerun-if-changed={root}/audio_analysis.h");
    println!("cargo:rerun-if-changed=windows-app-manifest.xml");
    build.compile("automix_analysis");
    tauri_build::try_build(
        tauri_build::Attributes::new().windows_attributes(
            tauri_build::WindowsAttributes::new()
                .app_manifest(include_str!("windows-app-manifest.xml")),
        ),
    )
    .expect("failed to run tauri-build");
}
