use app::cli::commands::remove_one_line_ending;

#[test]
fn interactive_stdin_removes_one_line_ending_only() {
  for (input, expected) in [
    ("secret\n", "secret"),
    ("secret\r\n", "secret"),
    ("line one\nline two\n", "line one\nline two"),
    ("secret  \n", "secret  "),
    ("", ""),
  ] {
    let mut value = input.to_owned();
    remove_one_line_ending(&mut value);
    assert_eq!(value, expected);
  }
}

// A row with more cells than there are headers used to subtract from a
// width of zero, which panics in a debug build.
#[test]
fn a_table_row_wider_than_its_headers_still_renders() {
  let table = app::cli::output::render_table(
    &["KEY", "VALUE"],
    &[vec![
      "API_TOKEN".to_owned(),
      "set".to_owned(),
      "extra".to_owned(),
      "last".to_owned(),
    ]],
  );
  assert_eq!(
    table.lines().last().unwrap(),
    "API_TOKEN   set     extra   last"
  );
}
