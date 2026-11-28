const menus = [
  ...document.querySelectorAll(".compact-nav details, .layer-menu"),
];
for (const menu of menus)
  menu.addEventListener("toggle", () => {
    if (menu.open)
      for (const other of menus) if (other !== menu) other.open = false;
  });
document.addEventListener("click", (event) => {
  for (const m of menus)
    if (m.open && !m.contains(event.target)) m.open = false;
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape")
    for (const m of menus)
      if (m.open) {
        m.open = false;
        m.querySelector("summary").focus();
      }
});
