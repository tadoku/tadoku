/**
 * Classes for a Paper application's `<html>` and `<body>`. Paper ships no reset stylesheet: these zero-specificity
 * utilities set the document's surface, type, press feedback, focus ring and scrollbars, so any component utility
 * overrides them.
 */
export const documentClassName = [
  'bg-canvas text-ink font-body leading-body [text-size-adjust:100%]',
  // Every control shows its own press, so the browser's tap highlight would only cover it.
  '[-webkit-tap-highlight-color:transparent]',
  '[:where(&,&_*,&_::before,&_::after)]:box-border',
  '[:where(&_:is(button,input,select,textarea))]:text-inherit',
  '[:where(&_:is(button,input,select,textarea))]:[font:inherit]',
  '[:where(&_:is(img,svg))]:max-w-full',
  '[:where(&_[hidden])]:hidden!',
  '[:where(&_a)]:underline-offset-link',
  // `hover:` would add specificity outside `:where()`, so these repeat what it does.
  'pointer-fine:[:where(&_a:any-link:hover)]:text-link-hover',
  'pointer-fine:[:where(&_a:any-link:hover)]:decoration-hover',
  '[:where(&_:is(a:any-link,summary):active)]:text-link-hover',
  '[:where(&_a:any-link:active)]:decoration-hover',
  '[:where(&_:focus-visible)]:outline-ring',
  '[:where(&_:focus-visible)]:outline-focus',
  '[:where(&_:focus-visible)]:outline-offset-ring',
  "[:where(&_:is(main,h1,h2)[tabindex='-1']:focus-visible)]:outline-none",
  // Thin scrollbars: a token thumb on a transparent track. `scrollbar-color` inherits as a resolved colour, so each
  // nested `data-theme` scope declares it again; `scrollbar-width` does not inherit.
  '[:where(&,&_[data-theme])]:[scrollbar-color:var(--color-scrollbar-thumb)_transparent]',
  '[:where(&,&_*)]:[scrollbar-width:thin]',
  // Safari before 18.2 has neither property, so it gets the same look from the WebKit pseudo-elements. Safari 18.2
  // to 26.1 supports only `scrollbar-width`: thin, in system colours.
  'not-supports-[scrollbar-width:thin]:[:where(&,&_*)::-webkit-scrollbar]:[width:12px]',
  'not-supports-[scrollbar-width:thin]:[:where(&,&_*)::-webkit-scrollbar]:[height:12px]',
  'not-supports-[scrollbar-width:thin]:[:where(&,&_*)::-webkit-scrollbar-track]:bg-transparent',
  'not-supports-[scrollbar-width:thin]:[:where(&,&_*)::-webkit-scrollbar-corner]:bg-transparent',
  'not-supports-[scrollbar-width:thin]:[:where(&,&_*)::-webkit-scrollbar-thumb]:bg-scrollbar-thumb',
  'not-supports-[scrollbar-width:thin]:[:where(&,&_*)::-webkit-scrollbar-thumb]:[border:3px_solid_transparent]',
  'not-supports-[scrollbar-width:thin]:[:where(&,&_*)::-webkit-scrollbar-thumb]:[border-radius:12px]',
  'not-supports-[scrollbar-width:thin]:[:where(&,&_*)::-webkit-scrollbar-thumb]:[background-clip:content-box]',
  'not-supports-[scrollbar-width:thin]:[:where(&,&_*)::-webkit-scrollbar-thumb:hover]:bg-scrollbar-thumb-hover',
  // Base UI's scroll lock keeps a scrolling page's gutter (inline `scrollbar-gutter`), which a fixed backdrop can't
  // cover: the gutter paints the root's background colour, so match it to the scrim while a backdrop is open.
  '[&[style*=scrollbar-gutter]:has(.z-backdrop)]:bg-scrim-solid',
].join(' ')

export const bodyClassName = 'm-0 min-h-full bg-canvas text-ink text-body'
