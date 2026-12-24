// No console window behind the app in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod update;

// Everything else runs in the web view; the shell opens the window and keeps the program up to date.
fn main() {
    update::clean_up();
    tauri::Builder::default()
        .manage(update::Updater::default())
        .invoke_handler(tauri::generate_handler![update::update_check, update::update_download, update::update_install])
        .run(tauri::generate_context!())
        .expect("Pixlet could not start");
}
