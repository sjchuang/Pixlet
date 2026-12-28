//! Finds newer releases on GitHub, downloads them and swaps them in.
//!
//! A download is only used if it matches the SHA-256 digest that GitHub's API lists for it. The page
//! can start each step but has no say in what is fetched or run.

use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::error::Error;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{ipc::Channel, AppHandle, State};

const RELEASES: &str = "https://api.github.com/repos/sjchuang/pixlet/releases?per_page=100";

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Installed,
    Portable,
    /// Part of a Python package: only pip should replace it.
    Pip,
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    prerelease: bool,
    assets: Vec<Asset>,
}
#[derive(Clone, Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    digest: Option<String>,
    size: u64,
}

#[derive(Serialize)]
pub struct Update {
    version: String,
    kind: Kind,
}

#[derive(Default)]
pub struct Updater {
    found: Mutex<Option<Asset>>,
    ready: Mutex<Option<PathBuf>>,
}

type Res<T> = Result<T, Box<dyn Error>>;

fn kind(exe: &Path) -> Kind {
    let dir = exe.parent().unwrap_or(exe);
    if dir.join("uninstall.exe").exists() {
        Kind::Installed
    } else if dir.join("../__main__.py").exists() {
        Kind::Pip
    } else {
        Kind::Portable
    }
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .tls_config(ureq::tls::TlsConfig::builder().provider(ureq::tls::TlsProvider::NativeTls).root_certs(ureq::tls::RootCerts::PlatformVerifier).build())
        .user_agent(concat!("Pixlet/", env!("CARGO_PKG_VERSION")))
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_recv_response(Some(Duration::from_secs(30)))
        .timeout_recv_body(Some(Duration::from_secs(1800)))
        .build()
        .into()
}

/// Stable versions are x.y.0; every other patch number is a beta.
fn is_beta(version: &Version, release: &Release) -> bool {
    version.patch != 0 || !version.pre.is_empty() || release.prerelease
}

fn find(beta: bool) -> Res<Option<(Asset, Update)>> {
    // The override lets the smoke test offer releases of its own.
    let url = std::env::var("PIXLET_RELEASE_URL").unwrap_or_else(|_| RELEASES.into());
    let releases: Vec<Release> = serde_json::from_reader(agent().get(&url).call()?.into_body().into_reader())?;
    let current = Version::parse(env!("CARGO_PKG_VERSION"))?;
    let newest = releases
        .into_iter()
        .filter_map(|r| Some((Version::parse(r.tag_name.trim_start_matches('v')).ok()?, r)))
        .filter(|(v, r)| *v > current && (beta || !is_beta(v, r)))
        .max_by(|(a, _), (b, _)| a.cmp(b));
    let Some((version, release)) = newest else { return Ok(None) };
    let kind = kind(&std::env::current_exe()?);
    let suffix = if kind == Kind::Installed { "-setup.exe" } else { "-portable.exe" };
    let asset = release.assets.into_iter().find(|a| a.name.ends_with(suffix)).ok_or("the release has no Windows program")?;
    Ok(Some((asset, Update { version: version.to_string(), kind })))
}

fn fetch(asset: &Asset, to: &Path, on_progress: &Channel<f64>) -> Res<()> {
    let expected = asset.digest.as_deref().and_then(|d| d.strip_prefix("sha256:")).ok_or("the release lists no checksum")?;
    let mut body = agent().get(&asset.browser_download_url).call()?.into_body().into_reader();
    let mut file = File::create(to)?;
    let mut hash = Sha256::new();
    let mut buf = vec![0; 1 << 16];
    let (mut done, mut shown) = (0u64, 0u64);
    loop {
        let n = body.read(&mut buf)?;
        if n == 0 {
            break;
        }
        file.write_all(&buf[..n])?;
        hash.update(&buf[..n]);
        done += n as u64;
        if done > asset.size {
            return Err("the download is larger than expected".into());
        }
        if (done - shown) * 100 >= asset.size {
            shown = done;
            on_progress.send(done as f64 / asset.size as f64)?;
        }
    }
    file.sync_all()?;
    let got: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if !got.eq_ignore_ascii_case(expected) {
        return Err("the checksum does not match".into());
    }
    Ok(())
}

/// The new program waits beside the old one, which shows early whether the folder can be written to.
fn beside(exe: &Path, extension: &str) -> PathBuf {
    exe.with_extension(extension)
}

/// Windows cannot overwrite a running program but does let it be renamed.
fn swap(exe: &Path, new: &Path) -> Res<()> {
    let old = beside(exe, "old");
    let _ = fs::remove_file(&old);
    fs::rename(exe, &old)?;
    if let Err(e) = fs::rename(new, exe) {
        fs::rename(&old, exe)?;
        return Err(e.into());
    }
    Ok(())
}

/// Removes what an earlier update left behind.
pub fn clean_up() {
    if let Ok(exe) = std::env::current_exe() {
        if kind(&exe) == Kind::Portable {
            std::thread::spawn(move || {
                // The previous program may still be closing.
                for _ in 0..20 {
                    if fs::remove_file(beside(&exe, "old")).is_ok() || !beside(&exe, "old").exists() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(500));
                }
            });
        }
    }
}

#[tauri::command(async)]
pub fn update_check(updater: State<Updater>, beta: bool) -> Result<Option<Update>, String> {
    let found = find(beta).map_err(|e| e.to_string())?;
    let (asset, update) = found.unzip();
    *updater.found.lock().unwrap() = asset;
    Ok(update)
}

#[tauri::command(async)]
pub fn update_download(updater: State<Updater>, on_progress: Channel<f64>) -> Result<(), String> {
    let asset = updater.found.lock().unwrap().clone().ok_or("nothing to download")?;
    let run = || -> Res<PathBuf> {
        let exe = std::env::current_exe()?;
        let to = match kind(&exe) {
            Kind::Installed => std::env::temp_dir().join("Pixlet-update-setup.exe"),
            Kind::Portable => beside(&exe, "new"),
            Kind::Pip => return Err("pip looks after this copy".into()),
        };
        if let Err(e) = fetch(&asset, &to, &on_progress) {
            let _ = fs::remove_file(&to);
            return Err(e);
        }
        Ok(to)
    };
    *updater.ready.lock().unwrap() = Some(run().map_err(|e| e.to_string())?);
    Ok(())
}

#[tauri::command(async)]
pub fn update_install(app: AppHandle, updater: State<Updater>) -> Result<(), String> {
    let new = updater.ready.lock().unwrap().clone().ok_or("nothing to install")?;
    let run = || -> Res<()> {
        let exe = std::env::current_exe()?;
        if kind(&exe) == Kind::Installed {
            // A small progress window, no questions, then Pixlet opens again.
            Command::new(&new).args(["/P", "/R", "/UPDATE"]).spawn()?;
        } else {
            swap(&exe, &new)?;
            Command::new(&exe).spawn()?;
        }
        Ok(())
    };
    run().map_err(|e| e.to_string())?;
    app.exit(0);
    Ok(())
}
