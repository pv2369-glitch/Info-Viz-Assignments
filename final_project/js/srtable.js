// each chart gets a table only screen readers see, so nothing is hover-only for them
export function srTable(id, caption, cols, rows) {
  const box = d3.select(`#${id}`);
  if (box.empty()) return;
  box.html("");
  const t = box.append("table");
  t.append("caption").text(caption);
  t.append("thead").append("tr").selectAll("th").data(cols).join("th").attr("scope", "col").text((d) => d);
  t.append("tbody").selectAll("tr").data(rows).join("tr")
    .selectAll("td").data((r) => r).join("td").text((d) => d);
}
