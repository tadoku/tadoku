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

  function missingImport(error: unknown) {
    if (!(error instanceof TypeError)) return false
    const url = /^(?:Failed to fetch dynamically imported module: |error loading dynamically imported module: )(.+)$/.exec(error.message)?.[1]
    return url?.startsWith(assets)
  }

  const failedImports = new WeakSet<Error>()
  window.addEventListener('vite:preloadError', event => {
    if (!('payload' in event) || !(event.payload instanceof TypeError)) return
    const error = event.payload
    // Safari omits the URL. Only accept its message from Vite's own chunk loader.
    if (!missingImport(error) && error.message !== 'Importing a module script failed.') return
    // TanStack recognizes a missing module by its message prefix and retries each URL. Change that
    // prefix and wait until rendering needs the import. A hover alone can start the download.
    error.message = 'Page file unavailable. ' + error.message
    failedImports.add(error)
  })
  window.addEventListener('tadoku:render-error', event => {
    if (event instanceof CustomEvent && failedImports.has(event.detail)) missing()
  })
  window.addEventListener('unhandledrejection', event => {
    if (failedImports.has(event.reason) || missingImport(event.reason)) missing()
  })
}

/** Notify the inline recovery script when a failed import reaches a render boundary. */
export function reportRenderError(error: unknown) {
  window.dispatchEvent(new CustomEvent('tadoku:render-error', { detail: error }))
}

/** Install before the first stylesheet or module. The retry policy runs inline and must be self-contained. */
export function assetRecoveryScript(canRetry: () => boolean) {
  return `(${watchPageFiles.toString()})(${canRetry.toString()})`
}
