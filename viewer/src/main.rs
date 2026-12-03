fn main() {
    if let Err(error) = runes_viewer::serve(std::env::args_os().skip(1)) {
        eprintln!("{error}");
        std::process::exit(2);
    }
}
