// Always use Windows GUI subsystem so double-clicking never flashes a console window
#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

fn main() {
    agent_guild_studio_lib::run()
}
