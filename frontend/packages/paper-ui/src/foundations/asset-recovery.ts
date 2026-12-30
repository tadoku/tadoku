// This runs from the document head, even when neither the application nor its styles can load.
// Keep it self-contained. The server sends the function itself, without the rest of Paper.
function watchPageFiles(canRetry: () => boolean) {
  const key = 'tadoku-page-retried'
  const assets = location.origin + '/assets/'
  let edited = false
  let handling = false
  let leaving = -Infinity
  for (const event of ['input', 'change', 'submit']) {
    window.addEventListener(event, () => { edited = true }, true)
  }
  window.addEventListener('beforeunload', () => { leaving = performance.now() })

  function retry(automatic: boolean) {
    try {
      if (automatic && sessionStorage.getItem(key)) return false
      sessionStorage.setItem(key, '1')
    } catch {
      if (automatic) return false
    }
    // A fresh GET even for a document reached by POST. A fragment alone would stay in this document.
    location.replace(location.href.replace(/#.*/, ''))
    return true
  }

  function recover() {
    if (document.querySelector('button[aria-busy=true], form[aria-busy=true]')) {
      const observer = new MutationObserver(() => {
        observer.disconnect()
        recover()
      })
      observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ['aria-busy'] })
      return
    }

    const unsafe = !canRetry()
    const draft = edited || document.querySelector('textarea, select, [contenteditable=true]')
      || Array.from(document.querySelectorAll('input')).some(field =>
        field.type !== 'hidden' && (field.value || field.checked !== field.defaultChecked))
    if (!unsafe && !draft && retry(true)) return

    const dialog = document.createElement('dialog')
    const title = document.createElement('strong')
    title.textContent = "Part of this page didn't load."
    dialog.setAttribute('aria-label', title.textContent)
    dialog.style.cssText = 'margin:auto;padding:1.25rem;border:1px solid;border-radius:.5rem;background:Canvas;color:CanvasText;font:1rem/1.5 system-ui'
    dialog.append(title)
    if (draft && !unsafe) dialog.append(document.createElement('br'), 'Reloading may erase your changes.')
    dialog.append(document.createElement('br'))
    function button(label: string, action: () => void) {
      const control = document.createElement('button')
      control.textContent = label
      control.style.cssText = 'margin:.75rem .5rem 0 0;padding:.5rem .75rem;border:1px solid;border-radius:.25rem;cursor:pointer;font:inherit'
      control.onclick = action
      dialog.append(control)
    }
    if (draft || unsafe) button('Stay on page', () => dialog.close())
    if (!unsafe) button(draft ? 'Reload anyway' : 'Try again', () => retry(false))
    dialog.onclose = () => {
      dialog.remove()
      handling = false
    }
    document.body.append(dialog)
    dialog.showModal()
  }

  function missing() {
    if (handling || performance.now() - leaving < 3000) return
    handling = true
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', recover, { once: true })
    else recover()
  }

  window.addEventListener('error', ({ target }) => {
    if (target instanceof HTMLScriptElement && target.src.startsWith(assets)) missing()
    if (target instanceof HTMLLinkElement && target.rel === 'stylesheet' && target.href.startsWith(assets)) missing()
  }, true)

  function failedImport(error: unknown) {
    if (!(error instanceof TypeError)) return
    const url = /^(?:Failed to fetch dynamically imported module: |error loading dynamically imported module: )(.+)$/.exec(error.message)?.[1]
    if (url?.startsWith(assets)) missing()
  }
  window.addEventListener('vite:preloadError', event => {
    if (!('payload' in event)) return
    // Safari omits the URL. Only accept its message from Vite's own chunk loader.
    if (event.payload instanceof TypeError && event.payload.message === 'Importing a module script failed.') missing()
    else failedImport(event.payload)
  })
  window.addEventListener('unhandledrejection', event => failedImport(event.reason))
}

/** Install before the first stylesheet or module. The retry policy runs inline and must be self-contained. */
export function assetRecoveryScript(canRetry: () => boolean) {
  return `(${watchPageFiles.toString()})(${canRetry.toString()})`
}
