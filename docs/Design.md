---
name: Soft Wellness
register: product
colors:
  canvas: '#FFFFFF'
  canvas-soft: '#FAFAFA'
  surface: '#FFFFFF'
  surface-muted: '#F4F4F4'
  ink: '#1C1C1C'
  ink-secondary: '#323232'
  ink-muted: 'rgba(28, 28, 28, 0.58)'
  ink-inverse: '#FFFFFF'
  line: 'rgba(28, 28, 28, 0.10)'
  line-strong: 'rgba(28, 28, 28, 0.18)'
  primary: '#98E2F4'
  primary-soft: '#E3F8FC'
  happy: '#FDB0E3'
  happy-soft: '#FFE7F6'
  calm: '#83F5CC'
  calm-soft: '#DDFFF1'
  dark-canvas: '#1C1C1C'
  dark-surface: '#323232'
  dark-line: 'rgba(255, 255, 255, 0.12)'
typography:
  display: Comic Relief
  body: Comic Relief
rounded:
  small: 10
  medium: 16
  large: 24
  panel: 30
  pill: 999
spacing:
  page: 20
  section: 28
  item: 14
  compact: 8
---

# Soft Wellness

Hmmmidea should feel calm, friendly, and lightweight. Use white or near-white surfaces, clear dark text, rounded controls, and generous spacing. Use existing [theme tokens](../src/constants/theme.ts) in application code.

## Color

| Color | Use |
| --- | --- |
| White `#FFFFFF` | Default screen and card background |
| Off-white `#FAFAFA` and light gray `#F4F4F4` | Separate nearby surfaces |
| Ink `#1C1C1C` and secondary ink `#323232` | Text, icons, and important controls |
| Cyan `#98E2F4` | Active navigation, selected controls, progress, and highlighted actions |
| Pink `#FDB0E3` | Positive, warm, or elevated states |
| Mint `#83F5CC` | Calm, stable, or completed states |

Use cyan as an accent. The pale variants work for larger cards and illustrations. Keep negative or difficult moods neutral unless a specific state needs a distinct color. Use muted ink for labels and secondary information where it preserves contrast.

For focused dark screens such as onboarding, use `#1C1C1C` for the canvas, `#323232` for raised controls, white for primary text, and translucent white for secondary text and borders. Use the same pastel accents where they remain legible.

## Typography

Use the bundled Comic Relief font. Regular works for body copy, and bold gives headings and actions a clear hierarchy. Use sentence case for headings.

| Element | Suggested size |
| --- | --- |
| Screen title | 28–32 px |
| Section title | 20–24 px |
| Card title | 16–18 px |
| Body copy | 15–16 px |
| Button text | 14–16 px |
| Metadata | 12–13 px |

## Layout and surfaces

- Use about 20 px of horizontal page padding, 24–32 px between major sections, and 8–14 px between related controls.
- Use white or soft pastel cards with about 14–18 px of padding and 16–24 px of corner radius. Give each card one purpose.
- Use spacing and surface changes to group content. Keep borders subtle, typically `rgba(28, 28, 28, 0.10)`. Reserve soft shadows for floating controls.
- Keep primary screens focused and avoid extra decoration, nested cards, gradients, glass effects, and heavy elevation.

## Buttons and choices

Use a near-black background with white text for the primary action. Secondary buttons can use white, muted gray, or a light outline. Give rectangular controls a 12–16 px radius and use pills for compact filters and choices. Buttons should be at least 48 px high, with 52–56 px for important bottom actions.

In dark flows, use dark surfaces with white text for unselected chips. Use cyan with dark text for selected chips. Leave about 10–12 px of vertical and 18–22 px of horizontal padding. Show selection with a label, mark, or other cue in addition to color.

## Navigation and settings

Use the bottom navigation for Home, Vault, Discuss, and Settings. Use simple line icons and highlight the active destination with a rounded soft cyan surface. Keep clear accessible labels even where the visible navigation uses icons.

Secondary screens use back navigation. Settings opens with a compact brand header and a seven-day activity summary. Group related settings on rounded list surfaces. Use concise row titles, short supporting copy, Phosphor icons, and a trailing caret. Keep provider controls in Settings light and reserve dark provider controls for focused onboarding.

## Search, charts, and illustrations

- Use a light search field with a subtle border, a dark search icon, a muted placeholder, and a height around 48 px. A pill or 16 px radius fits the design.
- Keep charts simple. Use thin lines, subtle grids, muted labels, and enough space around the data. Use cyan for the main trend and semantic accents where they have a purpose.
- Use simple hand-drawn illustrations with thick black outlines, minimal facial details, one dominant pastel shape, and generous empty space.

## Icons and motion

Use Phosphor icons with consistent weight. Pair an icon with text when the meaning is unclear. Give icon-only controls an accessible name.

Use motion to show a state change, such as a selected chip or a step transition. A short transition around 180–260 ms with an ease-out curve is usually enough. Follow the device's reduced-motion setting.

## Accessibility

- Give controls enough touch space, typically at least 48 px high or wide.
- Use strong text contrast. Dark ink works well on cyan, mint, and pink.
- Pair color with text or another visible cue for selection and emotional states.
- Support larger text without clipping controls and label icons and charts for assistive technology.
