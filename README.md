# Substantia

A Windows desktop application for PBR texture painting and material authoring, built with
Electron, React, Three.js (WebGL 2) and TypeScript. It runs fully offline.

## Install (end users)

1. Run `release\Substantia-Setup-1.0.0.exe`.
2. Follow the wizard (you can change the install folder). The installer contains both the
   **x64** (Intel/AMD) and **ARM64** (Snapdragon) builds and installs the right one automatically.
3. Start **Substantia** from the desktop shortcut or the Start menu.
4. Uninstall from *Settings > Apps > Installed apps*, or with `Uninstall Substantia.exe` in the install folder.

Node.js is **not** needed to run the installed program. The installer is not code-signed, so Windows
SmartScreen may show "Windows protected your PC": choose *More info > Run anyway*.

## Using the application

| Area | What it does |
| --- | --- |
| **Top bar** | Menus (File, Edit, Layer, Material, View, Window, Help), project buttons, undo/redo, tools (Paint, Eraser, Fill, Picker), brush size/opacity/flow/hardness, symmetry, display mode, lighting environment, Export. |
| **Left** | *Materials* (32 built-in PBR materials in 10 categories plus your own), *Brushes* (presets and every brush parameter), *Texture Sets* (resolution, AO baking, mesh info, reimport). |
| **Center** | 3D viewport. Left drag paints; right drag (or Alt+left) orbits; middle drag pans; wheel zooms; Shift+right drag rotates the lighting. |
| **Right** | *Layers* (paint, fill and folder layers, masks, blend modes, opacity, drag to reorder), *History*, *Properties* of the selected layer, *Display Settings*. |
| **Bottom** | *Texture Channels*: the values the brush paints into Base Color, Roughness, Metallic, Normal and Height, each with its own on/off switch and a channel view button. |

Panels can be resized with the splitters, moved to another dock area by dragging their tab, closed with
their × and reopened from the **Window** menu (*Reset Workspace Layout* restores the default).

### Typical workflow
1. **File > New Project**: pick a built-in shape or import an **OBJ, FBX, glTF or GLB** model; choose the
   texture resolution (256–4096). Each material of the model becomes a texture set. Models without usable
   UVs are unwrapped automatically.
2. **Apply materials**: double-click a material to add it as a fill layer. Edit its parameters in Properties.
3. **Paint**: select a paint layer and paint. Enable or disable channels in the bottom panel. Use
   *Brush Source > Material* to paint with a material.
4. **Stickers**: drag an image (PNG with transparency works best) from Explorer onto the model, paste one
   with `Ctrl+V`, or use *File > Place Image as Sticker*. It is projected from your view onto the surface:
   drag to move, drag a corner to scale, drag the top knob to rotate, use the wheel to resize, and orbit
   the camera to project it from another angle. *Apply* (Enter) keeps it as its own layer; *Cancel* (Esc)
   removes it. To move a placed sticker later, select its layer and press `T` (or *Properties > Move /
   Resize Sticker*): the camera returns to the view it was placed from and the handles reappear. Moving
   re-projects the image, so hide parts with a mask rather than the eraser.
5. **Masks**: right-click a layer > *Add Black Mask*, then paint white on the mask to reveal the layer
   (the toolbar shows whether you paint on the *Layer* or the *Mask*; press **M** to switch).
5. **Bake AO** in *Texture Sets* (used by the viewport, AO masks and the AO/ORM export).
6. **File > Export Textures**: Base Color, Roughness, Metallic, Normal (OpenGL or DirectX), Height, AO and
   packed ORM, as PNG or JPG, at 512/1024/2048/4096 or the texture set resolution, with edge padding.
7. **Save** (`Ctrl+S`): projects are single `.sproj` files containing the model, all layer textures,
   masks, materials and settings. Double-clicking a `.sproj` file opens it in Substantia.

Autosave (every 5 minutes by default, see *File > Preferences*) protects your work: if the application
or the PC stops unexpectedly, Substantia offers to recover the last autosave at the next start.
Press **F12** in the app for all keyboard shortcuts.

### Custom materials
*Material > New Custom Material* (or right-click a built-in > *Duplicate as Custom Material*) opens the
material editor. Materials can be procedural (11 pattern generators) or image based (load your own
base color / roughness / metallic / height / normal images). Custom materials are kept in your library
and can be exported/imported as `.smat` files.

## Build from source (developers)

Requires Node.js 22+ (development only).

```powershell
npm install
npm run dev        # development: Vite dev server + Electron
npm run build      # typecheck + production build
npm start          # run the production build in Electron
npm run dist       # build the Windows installer into release\
npm run icons      # regenerate build\icon.ico / icon.png
```

## Updates

Installed copies check [GitHub Releases](https://github.com/agentchewy99/substantia/releases) 10 seconds
after startup and every 4 hours (also **Help → Check for Updates…**). New versions download in the
background; **Restart & Update** installs them (you are asked to save first), otherwise they install when
the app quits.

### Publishing an update (developers)

```powershell
node scripts\release.mjs patch --notes "What changed"   # or minor / major / 1.2.3
```

The script bumps the version, checks the build, commits, tags `vX.Y.Z` and pushes. GitHub Actions
(`.github/workflows/release.yml`) then builds the installer in the cloud and publishes the release;
the script follows the run until it is done. `--local` builds and uploads from this PC instead.

## Architecture

```
src/main/            Electron main process (window, dialogs, file IO, settings, autosave, crash recovery)
src/shared/api.ts    Typed IPC contract between main and renderer (exposed through the preload bridge)
src/renderer/src/
  engine/            Three.js / WebGL engine
    Engine.ts        Texture sets, layer textures, GPU compositing (blend modes, masks, folders), AO baking
    Painter.ts       Projection painting: screen-space brush dabs rasterised in UV space, tiled undo
    Viewport.ts      Scene, camera/controls, HDR image-based lighting, display modes, 2D UV view, picking
    shaders.ts       GLSL: procedural materials, brushes, blending, padding, AO, normal-from-height
    model.ts         OBJ/FBX/glTF/GLB import, normalisation, texture-set split, UV islands
    unwrap.ts        Automatic UV unwrapping (box charts + shelf packing)
    Exporter.ts      Texture export; png.ts is a lossless PNG codec
    Environments.ts  Procedurally generated HDR environments
  project/ProjectIO.ts  .sproj container (zip: project.json, model, PNG layer textures)
  state/             Zustand store, undoable document commits, application actions
  ui/                React interface (title bar & menus, toolbar, docks, panels, dialogs)
```

Painting modifies real layer textures on the GPU: every dab is evaluated per texel in UV space, using
the texel's 3D position projected into the camera and occlusion against a depth pre-pass. Strokes
paint across UV seams and never paint through the model. Layers are composited per channel with
W3C blend formulas into the PBR maps used by the viewport's `MeshStandardMaterial` and by the exporter.
