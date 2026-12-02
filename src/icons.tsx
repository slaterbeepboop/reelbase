/**
 * Status marks for gallery cards. Icons instead of words: a card carries two facts
 * (is it on disk, is it tracked) and a caption per card would bury the artwork.
 * Every icon is inline SVG so there is no icon-font request and no library look.
 */

type IconProps = { title?: string }

const svgProps = {
  viewBox: '0 0 16 16',
  width: 13,
  height: 13,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  focusable: 'false' as const,
}

/** On disk: a play triangle, because that is the thing you can now do. */
export const IconAvailable = ({ title }: IconProps) => (
  <svg {...svgProps} role="img">
    {title && <title>{title}</title>}
    <path d="M5 3.4 12 8l-7 4.6z" fill="currentColor" stroke="none" />
  </svg>
)

/** Not on disk: a crossed cloud, the standard "not downloaded" mark. */
export const IconMissing = ({ title }: IconProps) => (
  <svg {...svgProps} role="img">
    {title && <title>{title}</title>}
    <path d="M4.2 11.5h6.4a2.4 2.4 0 0 0 .3-4.8 3.4 3.4 0 0 0-6.4-.6 2.7 2.7 0 0 0-.3 5.4Z" />
    <path d="M2.5 2.5l11 11" />
  </svg>
)

/** Tracked: a filled bookmark. */
export const IconTracked = ({ title }: IconProps) => (
  <svg {...svgProps} role="img">
    {title && <title>{title}</title>}
    <path d="M4 2.5h8v11l-4-3-4 3z" fill="currentColor" stroke="none" />
  </svg>
)

/** Not tracked: the same bookmark, hollow, so the pair reads as one toggle. */
export const IconUntracked = ({ title }: IconProps) => (
  <svg {...svgProps} role="img">
    {title && <title>{title}</title>}
    <path d="M4 2.5h8v11l-4-3-4 3z" />
  </svg>
)

/** Watching: an eye, because it means "I am in the middle of this". */
export const IconWatching = ({ title }: IconProps) => (
  <svg {...svgProps} role="img">
    {title && <title>{title}</title>}
    <path d="M1.6 8s2.4-4 6.4-4 6.4 4 6.4 4-2.4 4-6.4 4S1.6 8 1.6 8Z" />
    <circle cx="8" cy="8" r="1.7" />
  </svg>
)

/** Later: a clock. */
export const IconLater = ({ title }: IconProps) => (
  <svg {...svgProps} role="img">
    {title && <title>{title}</title>}
    <circle cx="8" cy="8" r="6" />
    <path d="M8 4.6V8l2.3 1.6" />
  </svg>
)

/** Done: a check. */
export const IconDone = ({ title }: IconProps) => (
  <svg {...svgProps} role="img">
    {title && <title>{title}</title>}
    <path d="M3 8.4 6.4 12 13 4.6" />
  </svg>
)

/** Play, sized for the hover panel. */
export const IconPlay = ({ title }: IconProps) => (
  <svg {...svgProps} role="img">
    {title && <title>{title}</title>}
    <path d="M5 3.4 12 8l-7 4.6z" fill="currentColor" stroke="none" />
  </svg>
)

/** Info, for opening the detail page. */
export const IconInfo = ({ title }: IconProps) => (
  <svg {...svgProps} role="img">
    {title && <title>{title}</title>}
    <circle cx="8" cy="8" r="6" />
    <path d="M8 7.4v3.8M8 5.1v.1" />
  </svg>
)
