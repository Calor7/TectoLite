# Changelog

All notable changes to TectoLite are documented here.

## Unreleased

## 1.1.6 - 2026-11-26

### Added

- The hint at the bottom of the map minimizes to a small Hint button with one click, so it no longer covers the shapes being edited. Hovering the button shows the current hint, and the choice is remembered.
- Experimental continuous ocean crust now derives mid-ocean ridges and seafloor from opening split boundaries. Young crust forms at spreading axes, deepens as it ages, and is offset by transforms. Heightmap exports shade ocean crust by age and include slow-ridge valleys and fast-ridge crests.

### Fixed

- A selected plate edge no longer freezes the map when that plate later has fewer points, after a vertex edit or on a timeline stage with a simpler shape. A drawing error now skips one frame instead of stopping all map updates.
- Timeline playback stops at the max time set in the footer instead of running past it. Before, only playable geological scenarios stopped at their end.
- Banded ocean crust where two rifts meet on one plate now fills the corner at the junction itself. Before, depending on the order the plates were created, the fill could stretch to the far ends of both rifts and cover the plate. Windows packages only; the web version picks this up with its next update.
- Updated the test and packaging toolchain to clear dependency security advisories.

## 1.1.5 - 2026-10-03

### Fixed

- Lines and polygons can follow each other with the Link tool and Motion links controls. Linked objects inherit their leader's motion, including later motion edits.
- Restored the Follow control for all drawn line types. Experimental ocean crust connections remain a separate optional action.
- Removed the vulnerable cached-download dependency from the Windows packaging toolchain, and limited application test discovery to source tests.

## 1.1.4 - 2026-10-01

### Fixed

- Selecting or clearing selection in large projects no longer constructs thousands of hidden history editors. History and Explorer Actions show 50 entries per page, preserving access to the complete saved history.
- Selection, import, undo/redo, and camera resizing avoid duplicate panel rebuilds.
- Timeline scrubbing checks geometry without formatting every historical coordinate. Small geometry and motion edits now invalidate the derivation cache correctly.
- Long motion histories advance through segments once instead of repeatedly rescanning earlier segments; rotation calculations no longer sort unrelated geometry stages.
- Updated Electron and compatible dependency patches to pass the release security audit.

## 1.1.3 - 2026-09-26

### Fixed

- Ocean slabs added later stay aligned with linked leaders that combine inherited and relative motion. Inserting a geometry stage no longer resets the linked rotation frame.
- Motion links to retired plates no longer choose an arbitrary split child as a fusion successor.

## 1.1.2 - 2026-09-25

### Fixed

- Loading a project now adapts its saved camera to the current canvas size, keeping centered globes centered while preserving saved pan, zoom and rotation. This also applies to merged imports, recovered sessions and starting templates.
- Viewport reconciliation no longer skips a newly loaded camera when the canvas backing store already has the correct dimensions.

## 1.1.1 - 2026-09-24

- First published geological-timeline release. Run template validation per variant so Windows coverage instrumentation does not exhaust a shared five-second timeout. Includes all v1.1.0 functionality below.

## 1.1.0 - 2026-09-24

### Added

- Four editable timeline templates: Pangaea to present and Earth to +500 million years, each with Covers and Covers + Plates variants. Includes native breakup and fusion, changing motion, animated coast deformation, new land and schematic geological processes.
- Geological chapter guide with age labels, sources, endpoint pause and a current-world branching workflow. Historical reconstruction and illustrative future scenarios are explicitly distinguished.
- Opt-in spherical interpolation between compatible geometry stages; save format 12 preserves it and scenario metadata.

### Fixed

- Split/fusion history edits synchronize ancestors, successors and linked display layers. Cascades update the playback endpoint; deleting a transition restores ancestors.
- Feature inheritance derives parent positions at the transition, making playback and direct chapter jumps agree.
- Saving a scenario from the middle keeps future successors, animation, geological age and feature history.

## 1.0.13 - 2026-09-24

### Changed

- Tool names are always visible in the toolbar. Removed the Show tool names toggle and its saved preference.

## 1.0.12 - 2026-09-24

### Improved

- Blank projects open with Draw ready, and the welcome screen presents three clear starting paths before example details.
- Link and Fuse show their workflow options while temporarily clearing the Properties panel from the map.
- Explorer group controls use a compact, named action menu with larger touch targets.
- Small-screen tool options appear as a bottom sheet; notifications no longer cover map guidance or the tool rail.
- Help stays labeled at desktop widths, and the timeline explains Ma.

## 1.0.11 - 2026-09-24

### Changed

- Added a Ko-fi support link beside the RefracturedGames credit in the app header on wide screens.

## 1.0.10 - 2026-09-24

### Added

- Visible Follows and Followed by relationships with plate selection, individual
  unlink actions, and a follower-first linking workflow.
- PNG export preview, independent map-layer controls, transparent artwork export,
  and a direct route to saving the editable project.
- RefracturedGames branding and an updated manual with plate-following guidance.

### Fixed

- Unlinking retains earlier linked motion. Replacing an existing relationship
  now explains its effect on history before it is applied.
- Cancelled or failed saves preserve recovery data; recovery clears only after
  a confirmed file write. Report downloads no longer claim to have finished.
- Property edits and Explorer visibility changes participate in Undo/Redo.
- Dialog focus, field labels and validation, filtered Explorer counts, and
  narrow-screen panels, timeline controls and tutorial help.
- Updated the development dependencies `js-yaml` and `joi` to patched versions
  so the release dependency audit passes.

### Changed

- Consolidated form controls and dialogs, moved detailed appearance controls
  into Settings, and clarified time, motion, geometry and recovery messages.

## 1.0.9 - 2026-09-01

### Fixed

- Kept automatic split and fusion plate names within the save-file limit and
  repaired affected automatic names when loading older savegames.

## 1.0.8 - 2026-08-24

### Fixed

- Kept the canvas painted while Explorer, Tool Options, and Properties animate
  open or closed by skipping no-op backing-store resets and redrawing real
  canvas resizes before the browser presents the frame.

## 1.0.7 - 2026-08-24

### Fixed

- Updated the release verification fixture for the new default-on motion-speed
  coloring so Windows downloads can be published by CI.

## 1.0.6 - 2026-08-24

### Changed

- Motion-label fill now shifts from its normal color at 6 cm/yr to the warning
  color at 8 cm/yr. The warning outline begins above 15 cm/yr and reaches full
  strength at 20 cm/yr; all four thresholds remain customizable. Speed coloring
  is enabled by default.
- Moved UI and canvas appearance controls from Settings to View. View now groups
  appearance, workspace panels, projection, reference images, camera views, and
  map display, while Settings contains simulation, planet, drawing-default, and
  experimental behavior.

## 1.0.5 - 2026-08-24

### Changed

- Speed-limit highlighting now starts at the 6 cm/yr base speed, reaches its
  light-red maximum at 15 cm/yr, and gains its outer outline from 15 to 20
  cm/yr. The three thresholds remain customizable in Appearance settings.

## 1.0.4 - 2026-08-24

### Added

- Added saved Appearance controls for canvas motion-label colors and optional
  speed-limit highlighting, including configurable warning start, realistic
  maximum, and full-outline thresholds.

### Changed

- Canvas motion labels are white by default. With speed highlighting enabled,
  labels transition to light red from 18 to 20 cm/yr, then gain a red outer
  outline that fades in from 20 to 25 cm/yr.
- Grouped the Ko-fi and Windows actions at the right edge of the header and
  renamed the rightmost action to **Download app**.

### Fixed

- Fixed canvas speed text losing contrast when it overlaps a landmass.

## 1.0.3 - 2026-08-24

### Added

- Added saved Appearance settings for UI background, panel, control, text, and
  accent colors, with a default-colors checkbox that restores theme precedence.

### Changed

- Motion units such as `cm/yr` and `deg/Ma` now use a dedicated high-contrast
  color: white in the default dark theme and near-black in the light theme.
- Light/Dark theme selection is now restored when the app starts.

## 1.0.2 - 2026-08-24

### Added

- Added a hover-activated, reduced-motion-aware Ko-fi mug animation with the
  creator attribution recorded in the README.
- Added a prominent web-only Windows download button targeting the portable
  executable from the latest GitHub Release.
- Added first-class flag labels with always-visible titles, click/hover detail
  expansion, globe occlusion, plate-relative or fixed anchoring, draggable
  anchors and text cards, grouping, locking, visibility, color, persistence,
  undo/redo, and merge-import support.
- Added durable crash recovery using an atomic desktop file or browser IndexedDB,
  with visible save status and a restore prompt after an interrupted session.
- Added a first-run project chooser, File and Help menus, keyboard-shortcut guide,
  accessible shared dialogs, and contextual workflow guidance.
- Added deep project-file validation and migration limits, a strict renderer CSP,
  lifecycle integration tests, and release coverage/security gates.
- Added signed-release configuration, cross-platform packaging, packaged export
  smoke tests, and SHA-256 artifact manifests.

### Changed

- Increased timeline surface and event-icon contrast in both themes.
- Tool names are now shown by default and can be hidden independently of the
  Tool Options dock.
- Tool Options and Properties are persistent, explicitly controlled docks;
  Properties now shows a calm empty state when nothing is selected.
- Kept Ko-fi as a dedicated top-right button in both the web and desktop apps,
  without duplicating it inside Help.
- Refined the interface with the Basalt Field palette, restrained monochrome
  icons, clearer controls, and responsive Refractured Games and Ko-fi links.
- Lines now render above landmasses at equal layer priority, while explicit
  layer values still control intentional overrides.
- Upgraded Electron and the release toolchain and hardened desktop navigation,
  permissions, IPC sender checks, application fuses, and autosave storage.

### Fixed

- Fixed tool changes collapsing or reopening sidebars and interrupting the
  workspace layout; panel visibility controls now keep their accessible state
  synchronized as well.
- Fixed right-sidebar tutorial cards covering the central manual and hardened
  tutorial content wrapping near its right edge.
- Fixed image export aspect-ratio handling so output crops the visible surface
  instead of revealing a wider or taller map area.
- Fixed custom colors not applying consistently to selected line features.
- Fixed overlays such as orogenies drifting after their linked parent plates
  fuse, including later changes to the fused plate's motion.
- Fixed current-time exports retaining links to retired pre-fusion plates.

## 1.0.1 - 2026-07-17

### Added

- Added Shift-click range selection across visible Explorer entities, including bulk group assignment, dragging, and deletion.
- Added persistent per-group transparency controls with live canvas updates and undo support.

### Fixed

- Fixed Settings and View dropdowns being clipped inside the horizontally scrollable header.

## 1.0.0 - 2026-07-16

### Changed

- Moved oceanic crust generation into a clearly marked Experimental settings section.
- Replaced overlapping ocean-generation toggles with one mutually exclusive strategy.
- Centralized persistent project-setting bindings and expanded unsaved-change tracking.
- Improved responsive header behavior, dropdown scrolling, keyboard dismissal, and tooltip accessibility.
- Renamed Event Timeline to Plate History and moved derived-boundary visualization into View.
- Split the large modern-Earth cover dataset into lazy-loaded chunks.
- Strengthened Electron IPC validation, explicit renderer sandboxing, and user-data bug-report storage.
- Expanded the standard verification and CI gate to include lint and Electron host-script syntax checks.
- Updated Electron, Vite, and the packaging toolchain to audited dependency versions with no known vulnerabilities.

### Added

- Added focused regression tests for split, fusion, boundary detection, settings markup, migration, and template loading.
- Added a reproducible TectoLite application icon and Windows portable-package configuration.
- Added a production Electron GeoPackage export smoke command.
- Added the Apache License 2.0 and packaged license notices.

### Fixed

- Fixed packaged startup by replacing the unpackaged `electron-is-dev` runtime dependency with Electron's built-in `app.isPackaged` state.
- Prevented duplicate IPC handler registration when recreating the application window.

### Removed

- Removed the retired guided-event automation prototype and its unused UI controls.

### Compatibility

- Added save-format migrations that remove retired event data and map legacy ocean-generation flags to the new strategy setting.
