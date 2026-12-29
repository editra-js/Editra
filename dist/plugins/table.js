/**
 * Table creation, selection, resizing, structure editing, and pagination data.
 * Table handles are temporary UI; serialization removes them while preserving
 * semantic sections such as `thead`, `tbody`, and `tfoot`.
 */
(function (global) {
  "use strict";

  const installations = new WeakMap();
  let tableSequence = 0;

  function nextFrame() {
    return new Promise((resolve) => global.requestAnimationFrame(resolve));
  }

  /** Resolves a table from a table, wrapper, cell, row, or descendant node. */
  function getTable(value) {
    if (value instanceof HTMLTableElement) return value;
    if (value instanceof HTMLTableCellElement) return value.closest("table");
    return value?.table ?? value?.cell?.closest?.("table") ?? null;
  }

  /** Resolves the active table cell from options or the current selection. */
  function getCell(options = {}) {
    return options instanceof HTMLTableCellElement
      ? options
      : options.cell ?? null;
  }

  // Index each occupied slot once, including cells originating in earlier rows.
  // Reject ambiguous or oversized grids before applying any structural edit.
  function tableGrid(table) {
    const rows = [...table.rows];
    const slots = rows.map(() => []);
    const starts = new Map();
    let size = 0;
    for (const [y, row] of rows.entries()) {
      let x = 0;
      for (const cell of row.cells) {
        while (slots[y][x]) x++;
        const bottom = y + cell.rowSpan;
        size += cell.colSpan * cell.rowSpan;
        if (x + cell.colSpan > 1000 || !cell.rowSpan || size > 100000 || rows[bottom - 1]?.parentElement !== row.parentElement) return null;
        starts.set(cell, x);
        for (let i = y; i < bottom; i++) {
          for (let j = x; j < x + cell.colSpan; j++) {
            if (slots[i][j]) return null;
            slots[i][j] = cell;
          }
        }
        x += cell.colSpan;
      }
    }
    const width = slots[0]?.length;
    if (!width || slots.some(line => line.length !== width || line.includes(undefined))) return null;
    return { slots, starts, width };
  }

  function tableCells(table) {
    return [...table.rows].flatMap(row => [...row.cells]);
  }

  function scopedCells(cell, scope) {
    if (scope === "cell") return [cell];
    const grid = tableGrid(getTable(cell));
    if (!grid) return [];
    const column = grid.starts.get(cell);
    const cells = scope === "row" ? grid.slots[cell.parentElement.rowIndex]
      : scope === "column" ? grid.slots.map(line => line[column]) : [];
    return [...new Set(cells)];
  }

  function blankCell(row, before = null, source = null) {
    const header = row.parentElement.matches("thead") || source?.matches("th");
    const cell = document.createElement(header ? "th" : "td");
    if (header) cell.scope = source?.scope || "col";
    if (source) cell.style.cssText = source.style.cssText;
    cell.append(document.createElement("br"));
    row.insertBefore(cell, before);
    return cell;
  }

  // Never generate unbounded resize controls from hostile span attributes.
  function visualColumnCount(table) {
    const grid = tableGrid(table);
    const columns = table.querySelector(":scope > colgroup")?.children.length || 0;
    return Math.min(1000, Math.max(grid?.width || table.rows[0]?.cells.length || 1, columns));
  }

  /** Reads stored column widths and fills missing values evenly. */
  function visualColumnWidths(table) {
    const cells = [...(table.rows[0]?.cells ?? [])];
    const widths = [];
    cells.forEach((cell) => {
      const span = Math.max(1, cell.colSpan);
      const width = cell.getBoundingClientRect().width / span;
      for (let index = 0; index < span; index += 1) widths.push(width);
    });
    return widths;
  }

  /** Measures visible column edges when stored widths are unavailable. */
  function measuredColumnWidths(table, columns) {
    const measured = columns.map(
      (column) => column.getBoundingClientRect().width,
    );
    if (
      measured.length &&
      measured.every((width) => Number.isFinite(width) && width > 0)
    ) {
      return measured;
    }
    return visualColumnWidths(table);
  }

  /** Moves cell children while preserving a readable separator between values. */
  function appendCellContent(target, source) {
    if (
      target.textContent?.trim() ||
      target.querySelector("img, video, table, iframe")
    ) {
      target.append(document.createElement("br"));
    }
    while (source.firstChild) target.append(source.firstChild);
  }

  /** Positions column, row, and corner handles from measured table geometry. */
  function positionHandles(core, wrapper) {
    wrapper.dataset.editraTableId ||= String(++tableSequence);
    core.scheduleUpdate(`table-handles-${wrapper.dataset.editraTableId}`, () => {
      if (!wrapper.isConnected) return;
      const table = wrapper.querySelector("table");
      const firstRowCells = [...(table?.rows[0]?.cells ?? [])];
      if (!table || !firstRowCells.length) return;

      const wrapperRect = wrapper.getBoundingClientRect();
      wrapper
        .querySelectorAll(':scope > [data-editra-table-axis="column"]')
        .forEach((handle, column) => {
          let cursor = 0;
          const cell = firstRowCells.find((item) => {
            const end = cursor + Math.max(1, item.colSpan);
            if (column >= cursor && column < end) return true;
            cursor = end;
            return false;
          });
          if (!cell) return;
          const rect = cell.getBoundingClientRect();
          // A colspan has one DOM cell but several visual column boundaries.
          // Divide its measured width to place a handle at each boundary.
          const withinSpan = column - cursor + 1;
          handle.style.left = `${
            rect.left -
            wrapperRect.left + wrapper.scrollLeft +
            (rect.width * withinSpan) / Math.max(1, cell.colSpan)
          }px`;
        });

      wrapper
        .querySelectorAll(':scope > [data-editra-table-axis="row"]')
        .forEach((handle, index) => {
          const row = table.rows[index];
          if (row) {
            handle.style.top = `${
              row.getBoundingClientRect().bottom - wrapperRect.top + wrapper.scrollTop
            }px`;
            handle.style.width = `${table.getBoundingClientRect().width}px`;
          }
        });

      const corner = wrapper.querySelector(
        ':scope > [data-editra-table-axis="corner"]',
      );
      if (corner) {
        const tableRect = table.getBoundingClientRect();
        corner.style.left = `${tableRect.right - wrapperRect.left + wrapper.scrollLeft}px`;
        corner.style.top = `${tableRect.bottom - wrapperRect.top + wrapper.scrollTop}px`;
      }
    });
  }

  /** Places the whole-table resize handle at the measured bottom-right corner. */
  function positionCornerHandle(wrapper, table) {
    const corner = wrapper.querySelector(
      ':scope > [data-editra-table-axis="corner"]',
    );
    if (!corner) return;
    const wrapperRect = wrapper.getBoundingClientRect();
    const tableRect = table.getBoundingClientRect();
    corner.style.left = `${tableRect.right - wrapperRect.left + wrapper.scrollLeft}px`;
    corner.style.top = `${tableRect.bottom - wrapperRect.top + wrapper.scrollTop}px`;
  }

  /** Synchronizes the table's colgroup with its current visual columns. */
  function ensureColumns(table) {
    const columnCount = visualColumnCount(table);
    let colgroup = table.querySelector(":scope > colgroup");
    if (!colgroup) {
      colgroup = document.createElement("colgroup");
      if (table.caption) table.caption.after(colgroup);
      else table.prepend(colgroup);
    }
    while (colgroup.children.length < columnCount) {
      const column = document.createElement("col");
      column.style.width = `${100 / columnCount}%`;
      colgroup.append(column);
    }
    while (colgroup.children.length > columnCount) {
      colgroup.lastElementChild.remove();
    }
    return colgroup;
  }

  /** Adds non-persistent selection, resize, and movement UI around a table. */
  function decorateTable(core, table) {
    let wrapper = table.parentElement?.matches(".editra-table-frame") ? table.parentElement : null;
    if (wrapper && [...wrapper.childNodes].some(node =>
      node !== table && !node.matches?.("[data-editra-table-handle]") &&
      (node.nodeType !== Node.TEXT_NODE || node.textContent.trim()))) wrapper = null;
    if (!wrapper) {
      wrapper = document.createElement("div");
      wrapper.className = "editra-table-frame";
      // Wrapping a connected table rebases DOM ranges to the old parent.
      // Keep cell endpoints through this synchronous, identity-preserving move.
      const live = table.isConnected && core.activeRange(true);
      const saved = live || core.selection;
      const range = table.isConnected && core.isRangeInside(saved) &&
        table.contains(saved.commonAncestorContainer) && core.snapshotRange(saved);
      const endpoints = range && [range.startContainer, range.startOffset, range.endContainer, range.endOffset];
      if (table.isConnected) table.before(wrapper);
      wrapper.append(table);
      if (range) {
        range.setStart(endpoints[0], endpoints[1]);
        range.setEnd(endpoints[2], endpoints[3]);
        if (live) core.restoreSelection(range);
        else core.selection = range;
      }
    }

    table.style.tableLayout = "fixed";
    const colgroup = ensureColumns(table);
    wrapper
      .querySelectorAll(":scope > [data-editra-table-handle]")
      .forEach((handle) => handle.remove());

    const controls = document.createDocumentFragment();
    const selector = document.createElement("span");
    selector.className = "editra-table-select-handle";
    selector.dataset.editraTableHandle = "true";
    selector.dataset.editraTableAxis = "select";
    selector.dataset.editraDraggable = "true";
    selector.contentEditable = "false";
    selector.draggable = true;
    selector.tabIndex = 0;
    selector.setAttribute("role", "button");
    selector.setAttribute("aria-label", "Select entire table");
    selector.title = "Select or drag table";
    controls.append(selector);
    [...colgroup.children].forEach((_, index) => {
      const handle = document.createElement("span");
      handle.className = "editra-table-column-handle";
      handle.dataset.editraTableHandle = "true";
      handle.dataset.editraTableAxis = "column";
      handle.dataset.index = String(index);
      handle.contentEditable = "false";
      handle.setAttribute("aria-hidden", "true");
      controls.append(handle);
    });

    [...table.rows].forEach((_, index) => {
      const handle = document.createElement("span");
      handle.className = "editra-table-row-handle";
      handle.dataset.editraTableHandle = "true";
      handle.dataset.editraTableAxis = "row";
      handle.dataset.index = String(index);
      handle.contentEditable = "false";
      handle.setAttribute("aria-hidden", "true");
      controls.append(handle);
    });
    const corner = document.createElement("span");
    corner.className = "editra-table-corner-handle";
    corner.dataset.editraTableHandle = "true";
    corner.dataset.editraTableAxis = "corner";
    corner.contentEditable = "false";
    corner.setAttribute("aria-hidden", "true");
    corner.title = "Drag to resize entire table";
    controls.append(corner);
    wrapper.append(controls);
    positionHandles(core, wrapper);
    return wrapper;
  }

  /** Creates a semantic table in chunks so large grids do not block the UI. */
  async function createTable(rows, columns) {
    const table = document.createElement("table");
    table.dataset.editraBorder = "solid";
    table.dataset.editraBorderColor = "#1f1f1f";
    table.dataset.editraAllowRowSplitting = "true";
    table.dataset.editraExplicitRowSplitting = "false";
    table.dataset.editraKeepRowsTogether = "false";
    table.dataset.editraKeepTableTogether = "false";
    table.dataset.editraRepeatHeader = "true";
    const safeRows = Math.min(1000, Math.max(1, Number(rows) || 1));
    const safeColumns = Math.min(100, Math.max(1, Number(columns) || 1));
    const header = table.createTHead().insertRow();
    for (
      let columnIndex = 0;
      columnIndex < safeColumns;
      columnIndex += 1
    ) {
      const cell = document.createElement("th");
      cell.scope = "col";
      cell.style.border = "1px solid #1f1f1f";
      cell.append(document.createElement("br"));
      header.append(cell);
    }
    const body = safeRows > 1 ? table.createTBody() : null;

    for (let start = 1; start < safeRows; start += 25) {
      const fragment = document.createDocumentFragment();
      const end = Math.min(start + 25, safeRows);
      for (let rowIndex = start; rowIndex < end; rowIndex += 1) {
        const row = document.createElement("tr");
        for (
          let columnIndex = 0;
          columnIndex < safeColumns;
          columnIndex += 1
        ) {
          const cell = document.createElement("td");
          cell.style.border = "1px solid #1f1f1f";
          cell.append(document.createElement("br"));
          row.append(cell);
        }
        fragment.append(row);
      }
      body.append(fragment);
      if (end < safeRows) await nextFrame();
    }
    return table;
  }

  /** Creates, inserts, decorates, and selects a new table. */
  async function createAndInsertTable(core, rows, columns) {
    const saved = core.snapshotRange();
    const table = await createTable(rows, columns);
    if (core.destroyed || (saved && !core.restoreSelection(saved))) return false;
    const wrapper = decorateTable(core, table);
    if (!core.insertNode(wrapper)) return false;
    positionHandles(core, wrapper);
    return table;
  }

  /** Normalizes table columns and records one content/layout update. */
  function commit(core, table, cell) {
    if (table?.isConnected) {
      decorateTable(core, table);
      if (cell?.isConnected && !cell.contains(core.activeRange()?.commonAncestorContainer)) core.placeCaret(cell);
    }
    return core.commitEdit();
  }

  // A column is not one contiguous DOM range. Keep the real caret in the
  // anchor cell and paint separate ranges without serializing selection UI.
  function clearAxis(state) {
    const highlight = global.CSS.highlights?.get("editra-cells");
    for (const range of state.ranges) highlight?.delete(range);
    if (highlight?.size === 0) global.CSS.highlights.delete("editra-cells");
    state.ranges = [];
    state.axis = null;
  }

  function selectAxis(core, state, cell, axis) {
    if (!cell) return false;
    const cells = scopedCells(cell, axis);
    if (!cells.length || !core.placeCaret(cell)) return false;
    clearAxis(state);
    state.activeCell = cell;
    state.axis = axis;
    if (global.Highlight && global.CSS.highlights) {
      const highlight = global.CSS.highlights.get("editra-cells") || new Highlight();
      for (const item of cells) {
        const range = document.createRange();
        range.selectNodeContents(item);
        state.ranges.push(range);
        highlight.add(range);
      }
      global.CSS.highlights.set("editra-cells", highlight);
    }
    core.emitState();
    return cells;
  }

  function tableSelected(core, state) {
    const range = core.activeRange(true);
    return state.selectedTable?.isConnected && range && range.startContainer === range.endContainer &&
      range.endOffset === range.startOffset + 1 &&
      range.startContainer.childNodes[range.startOffset] === state.selectedTable;
  }

  /** Selects a table and exposes its resize and property controls. */
  function selectTable(core, state, options = {}) {
    const table =
      getTable(options) ||
      state.activeCell?.closest("table") ||
      activeTable(core);
    if (!table || !core.editor.contains(table)) return false;
    state.selectedTable
      ?.closest(".editra-table-frame")
      ?.classList.remove("is-table-selected");
    state.selectedTable = table;
    const wrapper = table.closest(".editra-table-frame");
    wrapper?.classList.add("is-table-selected");
    const range = document.createRange();
    range.selectNode(table);
    if (!core.restoreSelection(range)) return false;
    core.state.tableSelected = true;
    core.emitState();
    if (table.rows[0]?.cells[0]) openContextMenu(core, state, table.rows[0].cells[0]);
    return table;
  }

  /** Removes a table wrapper and places the caret in a safe paragraph. */
  function deleteTable(core, state, options = {}) {
    const table =
      getTable(options) ||
      state.selectedTable ||
      state.activeCell?.closest("table") ||
      activeTable(core);
    if (!table || !core.editor.contains(table)) return false;
    const wrapper = table.parentElement.matches(".editra-table-frame") ? table.parentElement : null;
    const paragraph = document.createElement("p");
    paragraph.append(document.createElement("br"));
    (wrapper || table).before(paragraph);
    (wrapper || table).remove();
    state.selectedTable = null;
    state.activeCell = null;
    core.state.tableSelected = false;
    core.focus();
    core.placeCaret(paragraph);
    return commit(core, null);
  }

  /** Validate the complete rectangle before moving any content. */
  function mergeCells(core, { cell, direction = "horizontal", count = 2 }) {
    const table = getTable(cell);
    const grid = table && tableGrid(table);
    count = Number(count);
    if (!grid || !Number.isInteger(count) || count < 2 || !["horizontal", "vertical"].includes(direction)) return false;
    const vertical = direction === "vertical";
    const cells = [cell];
    let width = cell.colSpan;
    let height = cell.rowSpan;
    while (cells.length < count) {
      const y = cell.parentElement.rowIndex + (vertical ? height : 0);
      const x = grid.starts.get(cell) + (vertical ? 0 : width);
      const next = grid.slots[y]?.[x];
      if (!next || next.parentElement.rowIndex !== y || grid.starts.get(next) !== x ||
          next.parentElement.parentElement !== cell.parentElement.parentElement ||
          (vertical ? next.colSpan !== width : next.rowSpan !== height)) return false;
      if (vertical) height += next.rowSpan;
      else width += next.colSpan;
      if (width > 1000 || height > 65534) return false;
      cells.push(next);
    }
    if (vertical) cell.rowSpan = height;
    else cell.colSpan = width;
    for (const other of cells.slice(1)) {
      appendCellContent(cell, other);
      other.remove();
    }
    return commit(core, table, cell);
  }

  function splitCell(core, { cell }) {
    const table = getTable(cell);
    const grid = table && tableGrid(table);
    if (!grid || (cell.colSpan === 1 && cell.rowSpan === 1)) return false;
    const x = grid.starts.get(cell);
    for (let i = 0; i < cell.rowSpan; i++) {
      const row = table.rows[cell.parentElement.rowIndex + i];
      const before = [...row.cells].find(item => grid.starts.get(item) > x);
      for (let j = i ? 0 : 1; j < cell.colSpan; j++) blankCell(row, before, cell);
    }
    cell.removeAttribute("rowspan");
    cell.removeAttribute("colspan");
    return commit(core, table, cell);
  }

  function addRow(core, options) {
    const { cell, position = "after" } = options;
    const table = getTable(options);
    const grid = table && tableGrid(table);
    if (!grid || (grid.slots.length + 1) * grid.width > 100000 || grid.slots.length >= 1000 || !["before", "after"].includes(position)) return false;
    const anchor = cell?.parentElement || table.rows[table.rows.length - 1];
    const before = position === "before";
    const section = !before && anchor.parentElement === table.tHead && !anchor.nextElementSibling
      ? table.tBodies[0] || table.createTBody() : anchor.parentElement;
    const index = section === anchor.parentElement ? anchor.sectionRowIndex + (before ? 0 : 1) : 0;
    const next = section.rows[index];
    const crossing = next ? grid.slots[next.rowIndex].filter(item => item.parentElement !== next) : [];
    const row = section.insertRow(index);
    for (const item of new Set(crossing)) item.rowSpan++;
    for (let i = crossing.length; i < grid.width; i++) blankCell(row);
    return commit(core, table, cell || row.cells[0]);
  }

  function deleteRow(core, options) {
    const table = getTable(options);
    const row = options.cell?.parentElement || options.row;
    const grid = table && tableGrid(table);
    if (!grid || !row || row.closest("table") !== table) return false;
    if (table.rows.length === 1) return deleteTable(core, installations.get(core), { table });
    const index = row.rowIndex;
    const section = row.parentElement;
    for (const item of new Set(grid.slots[index])) {
      if (item.rowSpan === 1) continue;
      item.rowSpan--;
      if (item.parentElement === row) {
        const next = table.rows[index + 1];
        const before = [...next.cells].find(other => grid.starts.get(other) > grid.starts.get(item));
        next.insertBefore(item, before || null);
      }
    }
    row.remove();
    if (!section.rows.length) section.remove();
    const target = grid.slots[index + 1] || grid.slots[index - 1];
    return commit(core, table, target[grid.starts.get(options.cell) ?? 0]);
  }

  function addColumn(core, options) {
    const { cell, position = "after" } = options;
    const table = getTable(options);
    const grid = table && tableGrid(table);
    if (!grid || (grid.width + 1) * grid.slots.length > 100000 || grid.width >= 1000 || !["before", "after"].includes(position)) return false;
    const x = cell ? grid.starts.get(cell) + (position === "before" ? 0 : cell.colSpan) : grid.width;
    const colgroup = ensureColumns(table);
    const expanded = new Set();
    grid.slots.forEach((line, y) => {
      const item = line[x];
      if (item && item === line[x - 1]) {
        if (!expanded.has(item)) item.colSpan++;
        expanded.add(item);
      } else {
        const row = table.rows[y];
        blankCell(row, [...row.cells].find(other => grid.starts.get(other) >= x));
      }
    });
    const column = document.createElement("col");
    column.style.width = 100 / (grid.width + 1) + "%";
    colgroup.insertBefore(column, colgroup.children[x] || null);
    return commit(core, table, cell);
  }

  function deleteColumn(core, options) {
    const { cell } = options;
    const table = getTable(options);
    const grid = table && tableGrid(table);
    if (!grid || grid.width <= 1) return false;
    const x = cell ? grid.starts.get(cell) : Number(options.column ?? 0);
    if (!Number.isInteger(x) || x < 0 || x >= grid.width) return false;
    const line = grid.slots[cell?.parentElement.rowIndex ?? 0];
    for (const item of new Set(grid.slots.map(row => row[x]))) {
      if (item.colSpan > 1) item.colSpan--;
      else item.remove();
    }
    table.querySelector(":scope > colgroup")?.children[x]?.remove();
    return commit(core, table, line[x + 1] || line[x - 1]);
  }

  function setHeaderRow(core, options) {
    const table = getTable(options);
    if (!table || !tableGrid(table)) return false;
    const enable = options.enabled ?? !table.tHead;
    if (typeof enable !== "boolean" || enable === !!table.tHead || table.tHead?.rows.length > 1) return false;
    const row = table.rows[0];
    if ([...row.cells].some(item => item.rowSpan > 1)) return false;
    const previous = row.parentElement;
    const section = enable ? table.createTHead() : table.tBodies[0] || table.createTBody();
    section.prepend(row);
    if (!previous.rows.length) previous.remove();
    const anchor = options.cell || core.containingBlock(core.activeRange(), "td,th");
    const index = anchor?.cellIndex ?? 0;
    for (const item of [...row.cells]) {
      const replacement = document.createElement(enable ? "th" : "td");
      for (const attr of item.attributes) replacement.setAttribute(attr.name, attr.value);
      if (enable) replacement.scope = "col";
      else replacement.removeAttribute("scope");
      replacement.append(...item.childNodes);
      item.replaceWith(replacement);
    }
    return commit(core, table, table.contains(anchor) ? anchor : row.cells[index] || row.cells[0]);
  }

  /** Applies table and cell border width/style settings. */
  function setTableBorder(core, options = {}) {
    const table = getTable(options);
    if (!table) return false;
    const style = options.style ?? table.dataset.editraBorder ?? "solid";
    if (!["solid", "dashed", "dotted", "double", "none"].includes(style)) return false;
    if (options.width != null && !global.CSS.supports("border-width", String(options.width))) return false;
    if (options.color != null && !global.CSS.supports("color", options.color)) return false;
    table.dataset.editraBorder = style;
    if (options.color) table.dataset.editraBorderColor = options.color;
    tableCells(table).forEach((cell) => {
      cell.style.borderStyle = style;
      if (options.width != null) cell.style.borderWidth = options.width;
      if (options.color) cell.style.borderColor = options.color;
    });
    return commit(core, table);
  }

  function activeTable(core) {
    return core.containingBlock(core.commandRange(), "table");
  }

  /** Applies a validated border color to the active table. */
  function setTableBorderColor(core, value = {}) {
    const options =
      typeof value === "string" ? { color: value } : value ?? {};
    const table = getTable(options) ?? activeTable(core);
    if (!table) return false;
    const requested =
      options.color || global.prompt("Table border color:", "#1f1f1f");
    const color = String(requested || "").trim();
    if (!global.CSS?.supports?.("color", color)) return false;
    table.dataset.editraBorderColor = color;
    tableCells(table).forEach((cell) => {
      cell.style.borderColor = color;
      cell.style.borderWidth ||= "1px";
      cell.style.borderStyle ||= table.dataset.editraBorder || "solid";
    });
    return commit(core, table);
  }

  /** Applies a validated background color to the active cell. */
  function setCellBackground(core, options = {}) {
    const cell = getCell(options);
    const table = getTable(cell);
    if (!cell || !table) return false;
    const color = options.color ?? "#fff2a8";
    const scope = options.scope ?? "cell";
    if (!global.CSS.supports("color", color)) return false;
    const cells = scopedCells(cell, scope);
    if (!cells.length) return false;
    cells.forEach((item) => {
      item.style.backgroundColor = color;
    });
    return commit(core, table);
  }

  /** Aligns the active table within the document content area. */
  function setTableAlignment(core, options = {}) {
    const cell = getCell(options);
    const table = getTable(options) ?? getTable(cell);
    if (!table) return false;
    const alignment = options.alignment ?? "left";
    if (!["left", "center", "right"].includes(alignment)) return false;
    const cells = cell ? [cell] : tableCells(table);
    cells.forEach((item) => {
      item.style.textAlign = alignment;
    });
    return commit(core, table);
  }

  function openGridSelector(core, options = {}) {
    document
      .querySelector(".editra-table-picker")
      ?.dispatchEvent(new CustomEvent("editra:close"));

    const gridRows = Math.min(20, Math.max(1, Number(options.gridRows) || 10));
    const gridColumns = Math.min(20, Math.max(1, Number(options.gridColumns) || 10));
    const picker = document.createElement("div");
    picker.className = "editra-table-picker";
    picker.dataset.editraUi = "true";
    picker.setAttribute("role", "dialog");
    picker.setAttribute("aria-label", "Choose table size");

    const grid = document.createElement("div");
    grid.className = "editra-table-grid";
    grid.style.setProperty("--editra-grid-columns", String(gridColumns));
    grid.setAttribute("role", "grid");

    const status = document.createElement("div");
    status.className = "editra-table-status";
    status.setAttribute("aria-live", "polite");
    status.textContent = "Choose table size";

    const fragment = document.createDocumentFragment();
    for (let row = 1; row <= gridRows; row += 1) {
      for (let column = 1; column <= gridColumns; column += 1) {
        const gridCell = document.createElement("button");
        gridCell.type = "button";
        gridCell.className = "editra-table-grid-cell";
        gridCell.dataset.row = String(row);
        gridCell.dataset.column = String(column);
        gridCell.setAttribute("role", "gridcell");
        gridCell.setAttribute("aria-label", `${row} by ${column} table`);
        gridCell.tabIndex = row === 1 && column === 1 ? 0 : -1;
        fragment.append(gridCell);
      }
    }
    grid.append(fragment);
    picker.append(grid, status);
    document.body.append(picker);

    const trigger = core.toolbar.getButton("table");
    const triggerRect = (trigger || core.toolbar.element)?.getBoundingClientRect();
    if (triggerRect) {
      const pickerWidth = gridColumns * 16 + 18;
      picker.style.width = `${pickerWidth}px`;
      picker.style.left = `${Math.max(
        12,
        Math.min(triggerRect.left, innerWidth - pickerWidth - 12),
      )}px`;
      picker.style.top = `${Math.min(
        triggerRect.bottom + 8,
        Math.max(8, innerHeight - picker.offsetHeight - 8),
      )}px`;
    }

    let dragging = false;
    let selectedRows = 0;
    let selectedColumns = 0;
    let unregister = () => {};
    let closed = false;
    trigger?.setAttribute("aria-expanded", "true");
    trigger?.setAttribute("aria-haspopup", "dialog");

    function gridCellFrom(target) {
      return target instanceof Element
        ? target.closest(".editra-table-grid-cell")
        : null;
    }

    function updateSelection(gridCell) {
      if (!gridCell) return;
      selectedRows = Number(gridCell.dataset.row);
      selectedColumns = Number(gridCell.dataset.column);
      core.scheduleUpdate("table-grid-highlight", () => {
        if (closed) return;
        status.textContent = `${selectedColumns} × ${selectedRows}`;
        grid.querySelectorAll(".editra-table-grid-cell").forEach((item) => {
          const active =
            Number(item.dataset.row) <= selectedRows &&
            Number(item.dataset.column) <= selectedColumns;
          item.classList.toggle("is-selected", active);
          item.setAttribute("aria-selected", String(active));
        });
      });
    }

    function handleDown(event) {
      const gridCell = gridCellFrom(event.target);
      if (!gridCell) return;
      event.preventDefault();
      dragging = true;
      updateSelection(gridCell);
    }

    function handleOver(event) {
      const gridCell = gridCellFrom(event.target);
      if (gridCell && (dragging || event.pointerType === "mouse")) {
        updateSelection(gridCell);
      }
    }

    function handleUp(event) {
      if (!dragging) return;
      const gridCell = gridCellFrom(event.target);
      if (gridCell) updateSelection(gridCell);
      dragging = false;
      if (gridCell && selectedRows && selectedColumns) {
        close();
        createAndInsertTable(core, selectedRows, selectedColumns);
      }
    }

    function handleKeydown(event) {
      const gridCell = gridCellFrom(event.target);
      if (event.key === "Escape") { close(); trigger?.focus(); }
      else if ((event.key === "Enter" || event.key === " ") && gridCell) {
        event.preventDefault();
        updateSelection(gridCell);
        close();
        createAndInsertTable(core, selectedRows, selectedColumns);
      } else if (gridCell && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
        event.preventDefault();
        const row = Math.max(1, Math.min(gridRows, Number(gridCell.dataset.row) + (event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0)));
        const column = Math.max(1, Math.min(gridColumns, Number(gridCell.dataset.column) + (event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0)));
        const next = grid.children[(row - 1) * gridColumns + column - 1];
        gridCell.tabIndex = -1;
        next.tabIndex = 0;
        next.focus();
        updateSelection(next);
      }
    }

    function handleOutside(event) {
      if (!state.contextMenu?.contains(event.target) && !core.toolbar.card.contains(event.target)) clearAxis(state);
      if (core.toolbar.popup?.panel !== picker && !picker.contains(event.target) && !trigger?.contains(event.target)) close();
    }

    function close() {
      if (closed) return;
      closed = true;
      grid.removeEventListener("pointerdown", handleDown);
      grid.removeEventListener("pointerover", handleOver);
      document.removeEventListener("pointerup", handleUp);
      document.removeEventListener("pointerdown", handleOutside);
      picker.removeEventListener("keydown", handleKeydown);
      picker.removeEventListener("editra:close", close);
      picker.remove();
      trigger?.setAttribute("aria-expanded", "false");
      unregister();
    }

    grid.addEventListener("pointerdown", handleDown);
    grid.addEventListener("pointerover", handleOver);
    document.addEventListener("pointerup", handleUp);
    document.addEventListener("pointerdown", handleOutside);
    picker.addEventListener("keydown", handleKeydown);
    picker.addEventListener("editra:close", close);
    unregister = core.registerCleanup(close);
    grid.firstElementChild.focus({ preventScroll: true });
    return picker;
  }

  /** Inserts a configured table or opens the visual grid-size chooser. */
  function insertTable(core, options = {}) {
    if (!options || typeof options !== "object") return false;
    const rows = Number(options.rows);
    const columns = Number(options.columns);
    if (options.rows != null || options.columns != null) {
      if (!Number.isInteger(rows) || !Number.isInteger(columns) || rows < 1 || columns < 1 || rows > 1000 || columns > 100) return false;
      return createAndInsertTable(core, rows, columns);
    }
    return openGridSelector(core, options);
  }

  // UI lives outside the editable document and never enters serialization/history.
  function positionTableToolbar(core, state) {
    const menu = state.contextMenu;
    const cell = state.activeCell;
    if (!menu || !cell?.isConnected) return;
    const table = cell.closest("table");
    const rect = table.getBoundingClientRect();
    const cellRect = cell.getBoundingClientRect();
    const editorRect = core.editor.getBoundingClientRect();
    const viewport = core.toolbar.popupViewport();
    menu.hidden = cellRect.bottom < Math.max(viewport.top, editorRect.top) || cellRect.top > Math.min(viewport.bottom, editorRect.bottom);
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const top = Math.max(viewport.top, Math.min(rect.top - height - 10, cellRect.top - height - 10));
    const below = rect.top - height - 10 < Math.max(viewport.top, editorRect.top);
    menu.classList.toggle("is-below", below);
    menu.style.left = `${Math.max(viewport.left, Math.min(rect.left + (rect.width - width) / 2, viewport.right - width))}px`;
    menu.style.top = `${Math.max(viewport.top, Math.min(below ? cellRect.bottom + 10 : top, viewport.bottom - height))}px`;
    const panel = menu.querySelector(".editra-table-panel");
    const trigger = menu.querySelector('[data-table-panel][aria-expanded="true"]');
    if (panel && trigger) {
      const anchor = trigger.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      const fitsBelow = anchor.bottom + panelRect.height + 2 <= viewport.bottom;
      panel.style.left = `${Math.max(viewport.left, Math.min(anchor.left, viewport.right - panelRect.width))}px`;
      panel.style.top = `${Math.max(viewport.top, Math.min(fitsBelow ? anchor.bottom + 2 : anchor.top - panelRect.height - 2, viewport.bottom - panelRect.height))}px`;
    }
  }

  function tableIcon(kind) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const paths = {
      column: ["M3 4h18v16H3z M9 4v16M15 4v16M3 10h18M3 15h18", "M9 4h6v16H9z"],
      row: ["M3 4h18v16H3z M9 4v16M15 4v16M3 10h18M3 15h18", "M3 10h18v5H3z"],
      merge: ["M3 4h18v16H3z M3 10h18M9 4v6M15 4v6M7 15h10m-3-3 3 3-3 3"],
      properties: ["M3 4h16v15H3z M3 9h16M8 4v15M3 14h9M16 14v8M12 18h8"],
      cell: ["M3 4h16v15H3z M3 9h16M8 4v15M3 14h9M16 14v8M12 18h8", "M8 9h11v5H8z"],
      delete: ["M3 4h18v16H3z M3 10h18M9 4v16M15 4v6M14 14l7 7m0-7-7 7"],
    };
    paths[kind].forEach((data, index) => {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", data);
      if (index) path.setAttribute("class", "editra-table-icon-accent");
      svg.append(path);
    });
    return svg;
  }

  function openContextMenu(core, state, cell) {
    state.contextMenu?.remove();
    state.activeCell = cell;
    const menu = document.createElement("div");
    menu.className = "editra-table-context-menu editra-table-balloon";
    menu.dataset.editraUi = "true";
    menu.setAttribute("role", "toolbar");
    menu.setAttribute("aria-label", "Table tools");
    const tools = document.createElement("div");
    tools.className = "editra-table-tools";
    [["column", "Column"], ["row", "Row"], ["merge", "Merge cells"], ["properties", "Table properties"], ["cell", "Cell properties"], ["delete", "Delete table"]].forEach(([kind, label]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.title = label;
      button.setAttribute("aria-label", label);
      button.append(tableIcon(kind));
      if (kind === "delete") button.dataset.tableCommand = "deleteTable";
      else {
        button.dataset.tablePanel = kind;
        button.setAttribute("aria-haspopup", ["properties", "cell"].includes(kind) ? "dialog" : "menu");
        button.setAttribute("aria-expanded", "false");
      }
      if (["column", "row", "merge"].includes(kind)) {
        const arrow = document.createElement("span");
        arrow.className = "editra-table-chevron";
        arrow.textContent = "⌄";
        button.append(arrow);
      }
      tools.append(button);
    });
    // Keep the editor range when using pointer-operated toolbar buttons.
    tools.addEventListener("pointerdown", (event) => {
      if (event.target.closest("button")) { core.captureSelection(); event.preventDefault(); }
    });
    menu.append(tools);
    document.body.append(menu);
    state.contextMenu = menu;
    positionTableToolbar(core, state);
  }

  function closeTablePanel(state) {
    state.contextMenu?.querySelector(".editra-table-panel")?.remove();
    state.contextMenu?.querySelectorAll("[data-table-panel]").forEach((button) => button.setAttribute("aria-expanded", "false"));
  }

  function changeRepeatRow(core, { cell, row = cell?.parentElement, sectionKey }, remove) {
    if (!row || core.editor.contentEditable !== "true" || core.state.codeView ||
        row.closest('[contenteditable="false"]')) return false;
    if (remove) {
      if (!row.hasAttribute("data-editra-repeat-row")) return false;
      row.removeAttribute("data-editra-repeat-row");
    } else {
      if (!global.EditraDocumentSchema.fields.metadata({ key: sectionKey }) ||
          Array.from(core.editor.querySelectorAll("[data-editra-repeat-row]")).some(other => other !== row)) return false;
      row.dataset.editraRepeatRow = sectionKey;
    }
    return commit(core, row.closest("table"), cell || row.cells[0]);
  }

  function appendRepeatActions(core, state, panel) {
    const cell = state.activeCell;
    const row = cell.parentElement;
    const marked = row.hasAttribute("data-editra-repeat-row");
    function action(label, run) {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "menuitem");
      button.textContent = label;
      if (run) button.addEventListener("click", run);
      panel.append(button);
      return button;
    }
    const configure = action(marked ? "Edit repeated row" : "Repeat row", () => {
      panel.replaceChildren();
      panel.classList.add("editra-table-properties");
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-label", "Repeat row");
      const form = document.createElement("form");
      form.className = "editra-table-property-fields";
      const label = document.createElement("label");
      label.textContent = "Section key";
      const input = document.createElement("input");
      input.required = true;
      input.value = row.dataset.editraRepeatRow ?? "";
      label.append(input);
      const apply = document.createElement("button");
      apply.type = "submit";
      apply.textContent = "Apply";
      form.append(label, apply);
      panel.append(form);
      input.addEventListener("input", () => {
        input.setCustomValidity("");
        input.removeAttribute("aria-invalid");
      });
      form.addEventListener("submit", event => {
        event.preventDefault();
        if (!core.executeCommand("setRepeatRow", { cell, sectionKey: input.value })) {
          input.setCustomValidity("Use a unique key starting with a letter, up to 64 letters, digits, underscores or hyphens. Reserved names are unavailable.");
          input.setAttribute("aria-invalid", "true");
          core.announce(input.validationMessage);
          input.reportValidity();
          return;
        }
        closeTablePanel(state);
        core.focus();
        core.placeCaret(cell);
      });
      positionTableToolbar(core, state);
      input.focus();
    });
    configure.disabled = !marked && !!core.editor.querySelector("[data-editra-repeat-row]");
    if (!marked) return;
    const remove = action("Remove repetition");
    remove.dataset.tableCommand = "removeRepeatRow";
    const productivity = core.plugins.get("productivity");
    if (!productivity || productivity.disabled) return;
    function openField(target) {
      if (!core.editor.contains(cell) || cell.parentElement !== row) return;
      closeTablePanel(state);
      core.focus();
      if (!core.restoreSelection() || !cell.contains(core.activeRange()?.commonAncestorContainer)) {
        core.placeCaret(cell, cell.childNodes.length);
      }
      core.executeCommand("insertMergeField", { repeatCell: cell, target });
    }
    action("Insert placeholder", () => openField());
    const keys = new Set();
    for (const field of cell.querySelectorAll("span[data-editra-placeholder]")) {
      const key = field.dataset.editraPlaceholder;
      if (keys.has(key)) continue;
      keys.add(key);
      action("Edit " + key, () => openField(field));
    }
  }

  function openTablePanel(core, state, kind, trigger) {
    const wasOpen = trigger.getAttribute("aria-expanded") === "true";
    closeTablePanel(state);
    if (wasOpen) return;
    trigger.setAttribute("aria-expanded", "true");
    const panel = document.createElement("div");
    panel.className = "editra-table-panel";
    panel.dataset.editraUi = "true";
    state.contextMenu.append(panel);
    if (["properties", "cell"].includes(kind)) {
      renderTableProperties(core, state, panel, kind === "cell");
    } else {
      panel.setAttribute("role", "menu");
      panel.setAttribute("aria-label", kind === "merge" ? "Merge cells" : `${kind === "row" ? "Row" : "Column"} actions`);
      const actions = kind === "row" ? [["addRow", "Insert row above", "before"], ["addRow", "Insert row below", "after"], ["deleteRow", "Delete row"], ["selectRow", "Select row"], ["setHeaderRow", state.activeCell.closest("table").tHead ? "Remove header row" : "Use first row as header"]]
        : kind === "column" ? [["addColumn", "Insert column left", "before"], ["addColumn", "Insert column right", "after"], ["deleteColumn", "Delete column"], ["selectColumn", "Select column"]]
          : [["mergeCells", "Merge cell right", "horizontal"], ["mergeCells", "Merge cell down", "vertical"], ["splitCell", "Split cell"], ["clearCell", "Clear cell contents"]];
      actions.forEach(([command, label, value]) => {
        if (command === "setHeaderRow") appendRepeatActions(core, state, panel);
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.dataset.tableCommand = command;
        button.setAttribute("role", "menuitem");
        if (command === "mergeCells") button.dataset.direction = value;
        else if (value) button.dataset.position = value;
        const cell = state.activeCell;
        button.disabled = command === "splitCell" ? cell.colSpan === 1 && cell.rowSpan === 1
          : command === "deleteColumn" ? visualColumnCount(cell.closest("table")) <= 1
            : command === "mergeCells" ? (value === "horizontal" ? !cell.nextElementSibling : !cell.closest("table").rows[cell.parentElement.rowIndex + cell.rowSpan]) : false;
        panel.append(button);
      });
    }
    positionTableToolbar(core, state);
    panel.querySelector("input, select, button:not(:disabled)")?.focus({ preventScroll: true });
  }

  /** Additional presentation properties share the existing commit/history path. */
  function setTablePresentation(core, options = {}) {
    const cell = getCell(options);
    const table = getTable(options) ?? getTable(cell);
    if (!table || !core.editor.contains(table)) return false;
    const target = options.scope === "cell" ? cell : table;
    if (!target || !table.contains(target)) return false;
    if (options.scope && !["cell", "table"].includes(options.scope)) return false;
    const backgrounds = target === cell ? scopedCells(cell, options.backgroundScope ?? "cell") : [];
    if (target === cell && !backgrounds.length) return false;
    const properties = options.properties ?? {};
    if (typeof properties !== "object" || !Object.keys(properties).length) return false;
    const allowed = ["width", "height", "borderWidth", "borderStyle", "borderColor", "backgroundColor", "padding", "textAlign", "verticalAlign", "marginLeft", "marginRight"];
    for (const [key, value] of Object.entries(properties)) {
      if (!allowed.includes(key) || (value !== "" && !global.CSS?.supports?.(key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`), value))) return false;
    }
    Object.entries(properties).forEach(([key, value]) => {
      target.style[key] = value;
      if (target === cell && key === "backgroundColor") {
        backgrounds.forEach(item => { item.style.backgroundColor = value; });
      }
      if (target === table && key.startsWith("border")) {
        tableCells(table).forEach((item) => { item.style[key] = value; });
      }
    });
    if (target === table) {
      if (properties.borderStyle != null) table.dataset.editraBorder = properties.borderStyle;
      if (properties.borderColor != null) table.dataset.editraBorderColor = properties.borderColor;
    }
    return commit(core, table);
  }

  function renderTableProperties(core, state, panel, isCell) {
    const cell = state.activeCell;
    const table = cell.closest("table");
    const target = isCell ? cell : table;
    const computed = getComputedStyle(target);
    panel.classList.add("editra-table-properties");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", isCell ? "Cell properties" : "Table properties");
    const heading = document.createElement("div");
    heading.className = "editra-table-properties-title";
    heading.textContent = isCell ? "Cell properties" : "Table properties";
    const form = document.createElement("form");
    const fields = document.createElement("div");
    fields.className = "editra-table-property-fields";
    const initial = {};
    function field(name, label, value, choices) {
      const wrapper = document.createElement("label");
      wrapper.textContent = label;
      const input = document.createElement(choices ? "select" : "input");
      input.name = name;
      input.setAttribute("aria-label", label);
      if (choices) choices.forEach(([key, text]) => {
        const option = document.createElement("option");
        option.value = key; option.textContent = text; input.append(option);
      });
      else { input.type = "text"; input.placeholder = name.includes("Color") ? "e.g. #ffffff" : "e.g. 100px or 50%"; }
      input.value = value;
      initial[name] = input.value;
      if (name.includes("Color")) {
        const control = document.createElement("div");
        control.className = "editra-table-color-control";
        const swatch = document.createElement("button");
        swatch.type = "button";
        swatch.className = "editra-table-color-swatch";
        swatch.setAttribute("aria-label", `Choose ${label.toLowerCase()}`);
        swatch.setAttribute("aria-expanded", "false");
        swatch.style.setProperty("--swatch-color", value || "transparent");
        input.addEventListener("input", () => {
          if (!input.value || global.CSS.supports("color", input.value)) swatch.style.setProperty("--swatch-color", input.value || "transparent");
        });
        swatch.addEventListener("click", (event) => {
          event.preventDefault();
          const existing = control.querySelector(".editra-table-color-palette");
          if (existing) { existing.remove(); swatch.setAttribute("aria-expanded", "false"); return; }
          panel.querySelectorAll(".editra-table-color-palette").forEach((item) => item.remove());
          panel.querySelectorAll(".editra-table-color-swatch").forEach((item) => item.setAttribute("aria-expanded", "false"));
          const palette = document.createElement("div");
          palette.className = "editra-table-color-palette";
          palette.setAttribute("role", "group");
          palette.setAttribute("aria-label", `${label} colors`);
          [["#000000", "Black"], ["#4d4d4d", "Dim gray"], ["#999999", "Gray"], ["#e6e6e6", "Light gray"], ["#ffffff", "White"], ["#e64c4c", "Red"], ["#e6994c", "Orange"], ["#e6e64c", "Yellow"], ["#4ce64c", "Green"], ["#4ce6e6", "Aqua"], ["#4c4ce6", "Blue"], ["#e64ce6", "Purple"]].forEach(([color, title]) => {
            const option = document.createElement("button");
            option.type = "button"; option.title = title;
            option.setAttribute("aria-label", title);
            option.style.backgroundColor = color;
            option.addEventListener("click", (click) => {
              click.preventDefault(); input.value = color;
              input.dispatchEvent(new Event("input", { bubbles: true }));
              palette.remove(); swatch.setAttribute("aria-expanded", "false"); input.focus();
            });
            palette.append(option);
          });
          control.append(palette); swatch.setAttribute("aria-expanded", "true");
          palette.querySelector("button").focus();
        });
        control.append(input, swatch); wrapper.append(control);
      } else wrapper.append(input);
      fields.append(wrapper);
    }
    field("borderStyle", "Border style", (isCell ? cell.style.borderStyle : table.dataset.editraBorder) || "solid", [["none", "None"], ["solid", "Solid"], ["dashed", "Dashed"], ["dotted", "Dotted"], ["double", "Double"]]);
    field("borderColor", "Border color", (isCell ? cell.style.borderColor : table.dataset.editraBorderColor) || "#1f1f1f");
    field("borderWidth", "Border width", cell.style.borderWidth || getComputedStyle(cell).borderTopWidth);
    field("backgroundColor", "Background", target.style.backgroundColor || "");
    field("width", "Width", target.style.width || "");
    field("height", "Height", target.style.height || "");
    if (isCell) {
      field("padding", "Padding", cell.style.padding || computed.paddingTop);
      field("textAlign", "Horizontal alignment", ["left", "center", "right", "justify"].includes(computed.textAlign) ? computed.textAlign : "left", [["left", "Left"], ["center", "Center"], ["right", "Right"], ["justify", "Justify"]]);
      field("verticalAlign", "Vertical alignment", computed.verticalAlign, [["top", "Top"], ["middle", "Middle"], ["bottom", "Bottom"]]);
      field("backgroundScope", "Apply background to", state.axis || "cell", [["cell", "Cell"], ["row", "Row"], ["column", "Column"]]);
    } else {
      field("tableAlignment", "Table alignment", table.style.marginLeft === "auto" ? table.style.marginRight === "auto" ? "center" : "right" : "left", [["left", "Left"], ["center", "Center"], ["right", "Right"]]);
    }
    const error = document.createElement("div");
    error.className = "editra-table-property-error";
    error.setAttribute("role", "alert");
    const actions = document.createElement("div");
    actions.className = "editra-table-property-actions";
    const cancel = document.createElement("button");
    cancel.type = "button"; cancel.textContent = "Cancel";
    cancel.addEventListener("click", () => { closeTablePanel(state); core.focus(); core.restoreSelection(); positionTableToolbar(core, state); });
    const save = document.createElement("button");
    save.type = "submit"; save.textContent = "Save"; save.className = "editra-table-save";
    actions.append(cancel, save);
    form.append(fields, error, actions);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const properties = {};
      let backgroundScope = "cell";
      for (const input of fields.querySelectorAll("input, select")) {
        let value = input.value.trim();
        if (input.name === "backgroundScope") { backgroundScope = value; continue; }
        if (value === initial[input.name]) continue;
        if (input.name === "tableAlignment") {
          properties.marginLeft = value === "left" ? "0px" : "auto";
          properties.marginRight = value === "right" ? "0px" : "auto";
          continue;
        }
        if (/^(width|height|padding|borderWidth)$/.test(input.name) && /^\d+(\.\d+)?$/.test(value)) value += "px";
        const cssName = input.name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
        if (value && !global.CSS.supports(cssName, value)) { error.textContent = `Enter a valid ${input.name.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)}.`; input.focus(); return; }
        properties[input.name] = value;
      }
      if (backgroundScope !== "cell" && !Object.hasOwn(properties, "backgroundColor")) properties.backgroundColor = fields.querySelector('[name="backgroundColor"]').value.trim();
      if (Object.keys(properties).length && core.executeCommand("setTablePresentation", { cell, table, scope: isCell ? "cell" : "table", backgroundScope, properties }) === false) {
        error.textContent = "These properties could not be applied."; return;
      }
      closeTablePanel(state);
      core.focus(); core.restoreSelection(); positionTableToolbar(core, state);
    });
    panel.append(heading, form);
  }

  /** Installs table commands, interaction listeners, hydration, and cleanup. */
  function install(core) {
    if (installations.has(core)) return installations.get(core);
    const state = {
      activeCell: null,
      ranges: [],
      axis: null,
      selectedTable: null,
      activeDragCleanup: null,
      contextMenu: null,
      unregisterCommands: [],
    };

    const commands = {
      insertTable: (options) => insertTable(core, options),
      selectRow: ({ cell }) => selectAxis(core, state, cell, "row"),
      selectColumn: ({ cell }) => selectAxis(core, state, cell, "column"),
      setHeaderRow: options => setHeaderRow(core, options),
      setRepeatRow: options => changeRepeatRow(core, options, false),
      removeRepeatRow: options => changeRepeatRow(core, options, true),
      clearCell: ({ cell }) => {
        if (!cell) return false;
        cell.replaceChildren(document.createElement("br"));
        return commit(core, getTable(cell), cell);
      },
      mergeCells: (options) => mergeCells(core, options),
      splitCell: (options) => splitCell(core, options),
      addRow: (options) => addRow(core, options),
      deleteRow: (options) => deleteRow(core, options),
      addColumn: (options) => addColumn(core, options),
      deleteColumn: (options) => deleteColumn(core, options),
      setTableBorder: (options) => setTableBorder(core, options),
      setTableBorderColor: (options) => setTableBorderColor(core, options),
      setCellBackground: (options) => setCellBackground(core, options),
      setTableAlignment: (options) => setTableAlignment(core, options),
      setTablePresentation: (options) => setTablePresentation(core, options),
      selectTable: (options) => selectTable(core, state, options),
      deleteTable: (options) => deleteTable(core, state, options),
      tableStressTest: async (options = {}) => {
        const rows = Math.max(100, Number(options.rows) || 120);
        const columns = Math.max(1, Number(options.columns) || 12);
        const startedAt = performance.now();
        const table = await createAndInsertTable(core, rows, columns);
        await nextFrame();
        const result = {
          rows,
          columns,
          cells: rows * columns,
          renderMs: Math.round(performance.now() - startedAt),
        };
        if (!options.keep) {
          table.closest(".editra-table-frame")?.remove();
          core.recordHistory();
        }
        return result;
      },
    };
    Object.entries(commands).forEach(([name, handler]) => {
      state.unregisterCommands.push(
        core.registerCommand(name, (options, ...args) => {
          if (name === "insertTable" || name === "tableStressTest") return handler(options, ...args);
          if (options instanceof HTMLTableCellElement) options = { cell: options };
          else if (options instanceof HTMLTableElement) options = { table: options };
          else if (typeof options === "string" && name === "setTableBorderColor") options = { color: options };
          else if (options != null && typeof options !== "object") return false;
          options = { ...options };
          const current = core.containingBlock(core.activeRange(), "td,th");
          if (!options.cell && !options.table && !options.row && current) options.cell = current;
          const table = getTable(options) || options.row?.closest?.("table") || (tableSelected(core, state) && state.selectedTable);
          if (!(table instanceof HTMLTableElement) || table.closest(".editra-editor") !== core.editor) return false;
          if (options.cell && (!(options.cell instanceof HTMLTableCellElement) ||
              options.cell.closest("table") !== table || !options.cell.parentElement.matches("tr"))) return false;
          if (options.row && (!(options.row instanceof HTMLTableRowElement) || options.row.closest("table") !== table ||
              (options.cell && options.cell.parentElement !== options.row))) return false;
          options.table = table;
          if (state.axis && !["setCellBackground", "setTablePresentation"].includes(name)) clearAxis(state);
          if (state.axis && state.activeCell === options.cell && name === "setCellBackground") options.scope ??= state.axis;
          return handler(options, ...args);
        }, {
          plugin: "table",
          source: "plugin",
        }),
      );
    });

    function handleResizeDown(event) {
      const handle = event.target.closest?.("[data-editra-table-handle]");
      const wrapper = handle?.closest(".editra-table-frame");
      const table = wrapper?.querySelector("table");
      if (!handle || !table || !core.editor.contains(wrapper)) return;

      event.preventDefault();
      state.activeDragCleanup?.();
      const axis = handle.dataset.editraTableAxis;
      if (axis === "select") {
        event.preventDefault();
        selectTable(core, state, { table });
        return;
      }
      const index = Number(handle.dataset.index);
      const startX = event.clientX;
      const startY = event.clientY;
      const rows = [...table.rows];
      const columns = [...ensureColumns(table).children];
      const initialWidths = measuredColumnWidths(table, columns);
      const initialTableWidth = table.getBoundingClientRect().width;
      const initialTableHeight = table.getBoundingClientRect().height;
      const initialRowHeights = rows.map(
        (row) => row.getBoundingClientRect().height,
      );
      const initialRowHeight = rows[index]?.getBoundingClientRect().height ?? 36;
      const wrapperStyle = getComputedStyle(wrapper);
      const wrapperContentWidth = Math.max(
        0,
        wrapper.clientWidth -
          (Number.parseFloat(wrapperStyle.paddingLeft) || 0) -
          (Number.parseFloat(wrapperStyle.paddingRight) || 0),
      );
      const minimumColumnWidth = 48;
      const minimumTableWidth = Math.max(
        minimumColumnWidth,
        columns.length * minimumColumnWidth,
      );
      const minimumProportionalTableWidth = Math.max(
        minimumTableWidth,
        ...initialWidths.map(
          (width) =>
            initialTableWidth * minimumColumnWidth / Math.max(1, width),
        ),
      );
      const maximumTableWidth = Math.max(
        initialTableWidth,
        (wrapperContentWidth || initialTableWidth) * 2,
      );
      const pointerId = event.pointerId;
      let latestX = startX;
      let latestY = startY;

      columns.forEach((column, columnIndex) => {
        column.style.width = `${initialWidths[columnIndex] ?? 80}px`;
      });
      table.style.width = `${initialTableWidth}px`;
      if (axis === "corner") {
        table.style.height = `${initialTableHeight}px`;
      } else if (axis === "row") {
        // A fixed table height redistributes space when a row shrinks. Preserve
        // the measured rows and let the table follow their combined height.
        rows.forEach((row, rowIndex) => {
          row.style.height = `${initialRowHeights[rowIndex]}px`;
        });
        table.style.height = "auto";
      }
      wrapper.classList.add("is-table-resizing", `is-resizing-${axis}`);
      handle.setPointerCapture?.(pointerId);

      function applyResize() {
        if (axis === "corner") {
          const requestedTableWidth = initialTableWidth + latestX - startX;
          const tableWidth = Math.max(
            minimumProportionalTableWidth,
            Math.min(maximumTableWidth, requestedTableWidth),
          );
          const widthScale = tableWidth / Math.max(1, initialTableWidth);
          columns.forEach((column, columnIndex) => {
            const width = Math.max(
              minimumColumnWidth,
              (initialWidths[columnIndex] ?? minimumColumnWidth) * widthScale,
            );
            column.style.width = `${width}px`;
          });
          table.style.width = `${tableWidth}px`;

          const minimumRowHeight = 24;
          const minimumTableHeight = Math.max(
            minimumRowHeight,
            rows.length * minimumRowHeight,
          );
          const tableHeight = Math.max(
            minimumTableHeight,
            initialTableHeight + latestY - startY,
          );
          const heightScale = tableHeight / Math.max(1, initialTableHeight);
          table.style.height = `${tableHeight}px`;
          rows.forEach((row, rowIndex) => {
            const height = Math.max(
              minimumRowHeight,
              (initialRowHeights[rowIndex] ?? minimumRowHeight) * heightScale,
            );
            row.style.height = `${height}px`;
          });
        } else if (axis === "column" && columns[index]) {
          const requestedDelta = latestX - startX;
          const currentWidth = initialWidths[index] ?? minimumColumnWidth;
          const nextColumn = columns[index + 1];
          if (nextColumn) {
            const nextWidth = initialWidths[index + 1] ?? minimumColumnWidth;
            const delta = Math.max(
              minimumColumnWidth - currentWidth,
              Math.min(nextWidth - minimumColumnWidth, requestedDelta),
            );
            columns[index].style.width = `${Math.round(currentWidth + delta)}px`;
            nextColumn.style.width = `${Math.round(nextWidth - delta)}px`;
            table.style.width = `${Math.round(initialTableWidth)}px`;
          } else {
            const requestedTableWidth = initialTableWidth + requestedDelta;
            const minimumOuterTableWidth = Math.max(
              minimumTableWidth,
              initialTableWidth - currentWidth + minimumColumnWidth,
            );
            const tableWidth = Math.max(
              minimumOuterTableWidth,
              Math.min(maximumTableWidth, requestedTableWidth),
            );
            const width = Math.max(
              minimumColumnWidth,
              currentWidth + tableWidth - initialTableWidth,
            );
            columns[index].style.width = `${Math.round(width)}px`;
            table.style.width = `${Math.round(tableWidth)}px`;
          }
        } else if (axis === "row" && rows[index]) {
          const height = Math.max(24, initialRowHeight + latestY - startY);
          rows[index].style.height = `${Math.round(height)}px`;
        }
        if (axis === "corner") positionCornerHandle(wrapper, table);
        positionHandles(core, wrapper);
      }

      function handleMove(moveEvent) {
        if (moveEvent.pointerId !== pointerId) return;
        if (moveEvent.cancelable) moveEvent.preventDefault();
        latestX = moveEvent.clientX;
        latestY = moveEvent.clientY;
        core.scheduleUpdate(`table-resize-${axis}`, applyResize);
      }

      function cleanupDrag() {
        document.removeEventListener("pointermove", handleMove);
        document.removeEventListener("pointerup", handleUp);
        document.removeEventListener("pointercancel", handleUp);
        if (handle.hasPointerCapture?.(pointerId)) {
          handle.releasePointerCapture(pointerId);
        }
        wrapper.classList.remove("is-table-resizing", `is-resizing-${axis}`);
        state.activeDragCleanup = null;
      }

      function handleUp(upEvent) {
        if (upEvent.pointerId !== pointerId) return;
        latestX = upEvent.clientX;
        latestY = upEvent.clientY;
        applyResize();
        cleanupDrag();
        commit(core, table);
      }

      state.activeDragCleanup = cleanupDrag;
      document.addEventListener("pointermove", handleMove);
      document.addEventListener("pointerup", handleUp);
      document.addEventListener("pointercancel", handleUp);
    }

    function handleCellPointerDown(event) {
      clearAxis(state);
      const cell = event.target.closest?.("td, th");
      if (!cell || !core.editor.contains(cell)) return;
      const objectInteraction = event.target.closest?.(
        ".editra-media-frame,[data-editra-table-handle],[contenteditable='false'][data-editra-selectable]",
      );
      state.activeCell = cell;
      if (state.selectedTable) {
        state.selectedTable
          .closest(".editra-table-frame")
          ?.classList.remove("is-table-selected");
        state.selectedTable = null;
        core.state.tableSelected = false;
      }
      if (!objectInteraction) core.clearObjectSelection();
      if (!objectInteraction && core.editor.contentEditable !== "false") openContextMenu(core, state, cell);
    }

    function handleContextMenu(event) {
      const cell = event.target.closest?.("td, th");
      if (!cell || !core.editor.contains(cell) || core.editor.contentEditable === "false") return;
      event.preventDefault();
      openContextMenu(core, state, cell, event.clientX, event.clientY);
    }

    function handleContextClick(event) {
      const panelButton = event.target.closest?.("[data-table-panel]");
      if (panelButton && state.contextMenu?.contains(panelButton)) {
        openTablePanel(core, state, panelButton.dataset.tablePanel, panelButton);
        return;
      }
      const button = event.target.closest?.("[data-table-command]");
      if (!button || !state.contextMenu?.contains(button)) return;
      const command = button.dataset.tableCommand;
      const table = state.activeCell?.closest("table");
      const rowIndex = state.activeCell?.parentElement.rowIndex ?? 0;
      const columnIndex = state.activeCell?.cellIndex ?? 0;
      if (state.selectedTable) {
        state.selectedTable.closest(".editra-table-frame")?.classList.remove("is-table-selected");
        state.selectedTable = null;
        core.state.tableSelected = false;
      }
      core.restoreSelection();
      const result = core.executeCommand(command, {
        cell: state.activeCell,
        table: state.activeCell?.closest("table"),
        direction: button.dataset.direction,
        style: button.dataset.style,
        alignment: button.dataset.alignment,
        position: button.dataset.position,
      });
      if (result === false) { core.announce("Table operation unavailable"); return; }
      closeTablePanel(state);
      if (!state.activeCell?.isConnected) {
        const row = table?.rows[Math.min(rowIndex, table.rows.length - 1)];
        state.activeCell = row?.cells[Math.min(columnIndex, row.cells.length - 1)] ?? null;
      }
      if (table?.isConnected && state.activeCell) {
        core.focus();
        core.placeCaret(state.activeCell);
        positionTableToolbar(core, state);
      } else {
        state.contextMenu?.remove(); state.contextMenu = null;
      }
    }

    function handleColor(event) {
      const borderInput = event.target.closest?.("[data-border-color]");
      if (borderInput && state.contextMenu?.contains(borderInput)) {
        core.executeCommand("setTableBorderColor", {
          table: state.activeCell?.closest("table"),
          color: borderInput.value,
        });
        return;
      }
      const input = event.target.closest?.("[data-color-scope]");
      if (!input || !state.contextMenu?.contains(input)) return;
      core.executeCommand("setCellBackground", {
        cell: state.activeCell,
        scope: input.dataset.colorScope,
        color: input.value,
      });
    }

    function handleOutside(event) {
      if (
        state.selectedTable &&
        !event.target.closest?.(".editra-table-frame") &&
        !state.contextMenu?.contains(event.target)
      ) {
        state.selectedTable
          .closest(".editra-table-frame")
          ?.classList.remove("is-table-selected");
        state.selectedTable = null;
        core.state.tableSelected = false;
        core.emitState();
      }
      if (
        state.contextMenu &&
        !state.contextMenu.contains(event.target) &&
        !core.editor.contains(event.target)
      ) {
        state.contextMenu.remove();
        state.contextMenu = null;
        state.activeCell = null;
      }
    }

    function handleSelectionChange() {
      if (state.contextMenu?.contains(document.activeElement)) return;
      if (core.toolbar.popup || core.menubar?.openMenu || core.menubar?.chooser) return;
      if (tableSelected(core, state)) { positionTableToolbar(core, state); return; }
      if (state.selectedTable) {
        state.selectedTable.closest(".editra-table-frame")?.classList.remove("is-table-selected");
        state.selectedTable = null;
        core.state.tableSelected = false;
      }
      const range = core.activeRange(true);
      const cell = core.containingBlock(range, "td,th");
      if (state.axis && cell !== state.activeCell) clearAxis(state);
      if (cell && core.editor.contains(cell) && core.editor.contentEditable !== "false") {
        if (state.activeCell !== cell) openContextMenu(core, state, cell);
        else positionTableToolbar(core, state);
      } else if (range) {
        state.contextMenu?.remove(); state.contextMenu = null; state.activeCell = null;
      }
    }

    function handleViewportChange() {
      core.scheduleUpdate("table-toolbar-position", () => positionTableToolbar(core, state));
    }

    function handleKeydown(event) {
      if (event.isComposing) return;
      if (!core.editor.contains(event.target) && !state.contextMenu?.contains(event.target)) return;
      if (core.editor.contains(event.target) && event.target.matches("input,select,textarea")) return;
      if (
        event.key === "Tab" &&
        !state.contextMenu?.contains(event.target) &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        const cell = core.containingBlock(core.activeRange(true), "td,th");
        const table = cell?.closest("table");
        if (cell && table && core.editor.contains(table)) {
          let cells = tableCells(table);
          const index = cells.indexOf(cell);
          let target = cells[index + (event.shiftKey ? -1 : 1)] || null;
          if (!target && !event.shiftKey) {
            if (!core.executeCommand("addRow", { table, cell, position: "after" })) return;
            cells = tableCells(table);
            target = cells[index + 1] || cells.at(-1) || null;
          }
          if (target) {
            event.preventDefault();
            event.stopPropagation();
            state.activeCell = target;
            core.editor.focus({ preventScroll: true });
            if (core.placeCaret(target)) {
              const row = target.parentElement.rowIndex + 1;
              const column = (tableGrid(table)?.starts.get(target) ?? target.cellIndex) + 1;
              core.announce(core.translate("table.position", "Row {row}, column {column}")
                .replace("{row}", row).replace("{column}", column));
            }
            core.emitState();
            return;
          }
        }
      }
      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        !state.contextMenu?.contains(event.target) &&
        tableSelected(core, state)
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        core.executeCommand("deleteTable", { table: state.selectedTable });
        return;
      }
      if (event.key === "Escape" && state.contextMenu) {
        event.preventDefault();
        if (state.contextMenu.querySelector(".editra-table-panel")) {
          const trigger = state.contextMenu.querySelector('[aria-expanded="true"]');
          closeTablePanel(state); positionTableToolbar(core, state);
          trigger?.focus();
        } else {
          state.contextMenu.remove(); state.contextMenu = null;
          core.focus(); core.restoreSelection();
        }
      }
      if (event.altKey && event.key === "F10" && state.activeCell?.isConnected) {
        event.preventDefault();
        if (!state.contextMenu) openContextMenu(core, state, state.activeCell);
        state.contextMenu.querySelector("button").focus();
      }
      if (state.contextMenu?.contains(event.target) && !event.target.matches("input, select, textarea")) {
        const group = event.target.closest('[role="menu"], .editra-table-tools');
        if (group && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
          event.preventDefault();
          const buttons = [...group.querySelectorAll("button:not(:disabled)")];
          const index = buttons.indexOf(event.target);
          if (event.key === "Home") return buttons[0]?.focus();
          if (event.key === "End") return buttons.at(-1)?.focus();
          buttons[(index + (event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length]?.focus();
        }
      }
    }

    const observer = new MutationObserver(() => {
      core.scheduleUpdate("table-removal-cleanup", () => {
        if (state.activeCell && !state.activeCell.isConnected) {
          state.contextMenu?.remove();
          state.contextMenu = null;
          state.activeCell = null;
          clearAxis(state);
        }
        if (state.selectedTable && !state.selectedTable.isConnected) {
          state.selectedTable = null;
          core.state.tableSelected = false;
        }
        positionTableToolbar(core, state);
      });
    });
    observer.observe(core.editor, { childList: true, subtree: true });

    core.editor.addEventListener("pointerdown", handleResizeDown);
    core.editor.addEventListener("pointerdown", handleCellPointerDown);
    core.editor.addEventListener("contextmenu", handleContextMenu);
    document.addEventListener("click", handleContextClick);
    document.addEventListener("change", handleColor);
    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleKeydown, true);
    document.addEventListener("selectionchange", handleSelectionChange);
    document.addEventListener("scroll", handleViewportChange, true);
    global.addEventListener("resize", handleViewportChange);

    core.registerCleanup(() => {
      state.activeDragCleanup?.();
      state.contextMenu?.remove();
      clearAxis(state);
      observer.disconnect();
      core.editor.removeEventListener("pointerdown", handleResizeDown);
      core.editor.removeEventListener("pointerdown", handleCellPointerDown);
      core.editor.removeEventListener("contextmenu", handleContextMenu);
      document.removeEventListener("click", handleContextClick);
      document.removeEventListener("change", handleColor);
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleKeydown, true);
      document.removeEventListener("selectionchange", handleSelectionChange);
      document.removeEventListener("scroll", handleViewportChange, true);
      global.removeEventListener("resize", handleViewportChange);
      state.unregisterCommands.forEach((unregister) => unregister());
      installations.delete(core);
    });

    installations.set(core, state);
    return state;
  }

  /** Plugin entry that installs table support and optionally inserts a table. */
  function TablePlugin(core, options) {
    install(core);
    return insertTable(core, options);
  }

  TablePlugin.install = install;
  TablePlugin.hydrate = function hydrate(core, root) {
    install(core);
    root.querySelectorAll("table").forEach((table) => {
      decorateTable(core, table);
    });
  };
  TablePlugin.stressTest = (core, options) =>
    core.executeCommand("tableStressTest", options);

  TablePlugin.plugin = Object.freeze({
    name: "table",
    label: "Insert table",
    icon: "table",
    command: "insertTable",
  });

  global.TablePlugin = TablePlugin;
  (global.EditraPlugins ??= Object.create(null)).table = TablePlugin;
})(window);
