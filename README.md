# Lineform 4.0

Lineform is a local workbench for arranging quotations and optional work titles as typographic posters or dated artwork. It opens in Simplified Chinese. The two interface themes and canvas surround are independent of the artwork palette.

## Run locally

```powershell
npm ci
npm run dev
```

Open [Lineform](http://127.0.0.1:5173/). Run `npm run build` to type-check and create the static site in `dist`, and `npm run preview` to serve that build locally. Fonts and preset images are served with the site.

## Author and export

Enter the quotation and an optional work title in **编辑原文**. The workbench starts with **文字海报**, the Paper colorway, and the 4:5 artboard. The **视图** tab contains the five template previews, the artwork palette, and the aspect ratio. Set the date with **日期**, or choose a calendar to set it. Subsequent calendar layouts share the saved date. Open **日期** while using **书页侧栏** to change its sidebar edge.

Use **拆分文本** in the source dialog or inspector to add removable boundaries at the caret. Each new box trims its outer whitespace. Quotation splits store that whitespace with the source so **编辑原文** can show the original words and breaks in reading order. **自动缩小** starts off on new text. When enabled, the inspector shows the actual size and tracking alongside the editable starting values.

Use **文本框**, **形状**, or **贴图** above the canvas. In **图层**, expand a component to select and edit a child. Shift-click on desktop or use **多选** on touch to select siblings. Group with **组合** or Ctrl+G and ungroup with **取消组合** or Ctrl+Shift+G. Within a component, select descendants to create a named **色组**, or choose a palette role for an existing set. Use **解除联动** before editing a member's color independently.

In an image's **裁切** section, turn on **固定图像** to adjust the mask edges or pan the source within the mask. **裁切缩放** changes source magnification around the aperture center. The workspace shows off-artboard objects during editing. **纯净预览**, PNG, and JPEG show the artboard intersection at the chosen ratio.

## Preset images

Put PNG, JPEG, or WebP files under `assets/presets/images/`. Subfolders are supported. Vite builds a catalog from the relative paths, using the actual decoded dimensions and alpha channel. Paths are the preset IDs, so moving or renaming a file changes its ID. Rebuild to regenerate the production catalog. With the dev server running, reload after adding or removing a file. Animated sources use a single static frame. The repository starts with an empty preset catalog.

Files imported through **素材** are available in the current session, including during undo and redo. **JSON 项目** embeds the original data for the imported images used by that project. Projects that use preset images refer to the installed preset paths.

## Project compatibility

Editable JSON uses schema version 4. It records the hierarchy, component transforms, named color sets, active civil date, quotation separators, ratio geometry, both protected layers, image apertures and source placement, and embedded session images. The open-project flow checks the document, color memberships, and image references before replacing the current composition.

Version 3 projects convert to editable calendar and poster furniture and retain their saved type, custom inks, dates, and image crops. Palette role links continue to follow the selected colorway, including the four revised v4 values. The captured calendar and cropped-image baselines are in `docs/fixtures/v3-baseline/`.

Supported version 1 and 2 projects migrate into **文字海报**. The importer preserves the quotation, work title, convertible text and straight lines, plus their editable geometry. It substitutes approved static faces for prototype fonts and uses the current poster furniture. Projects that reference retired images, contain unsupported custom layers, or depend on customized range styling receive a specific error.

The approved artwork faces and local notices are under `public/library/fonts/`, with face metadata in `src/artwork-fonts.json`. Interface fonts are under `public/ui`. The reference artwork under `references/templates/` is used for authoring only.
