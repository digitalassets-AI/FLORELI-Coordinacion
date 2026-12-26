// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::PathBuf;
use tauri::Manager;

#[tauri::command]
fn save_weekly_backup(app: tauri::AppHandle, week_folder: String, file_name: String, json_payload: String) -> Result<String, String> {
    let base_dir: PathBuf = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Error obteniendo directorio de datos: {}", e))?;
    let target_dir = base_dir.join("backups").join(&week_folder);
    fs::create_dir_all(&target_dir).map_err(|e| format!("Error creando carpeta semanal: {}", e))?;
    let file_path = target_dir.join(&file_name);
    fs::write(&file_path, json_payload.as_bytes()).map_err(|e| format!("Error guardando respaldo: {}", e))?;
    Ok(file_path.to_string_lossy().to_string())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![save_weekly_backup])
        .run(tauri::generate_context!())
        .expect("Error al ejecutar la aplicación de escritorio FlorCoord ERP");
}
