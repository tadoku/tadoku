import { fixture, seedConsent, state, type Answer, type Scope } from './oauth-fixture'

// The OAuth fixture API on its own, for looking at the consent and device pages by hand (see README.md). Never a test.
// Device codes pick the case: XMHT-FKJH a first connection, MORE-ACCS more access, EXPD-CODE an expired code;
// an authorize request asking for logs:write is a return visit from the code page.
const shiori = (scopes: Scope[], granted: Scope[] = []) =>
  ({ ...seedConsent(), app_name: 'Shiori', owner_display_name: 'antonve', scopes, granted_scopes: granted })
const devices: Record<string, Answer> = {
  XMHTFKJH: { status: 200, body: shiori(['profile:read', 'logs:read', 'logs:write']) },
  MOREACCS: { status: 200, body: shiori(['profile:read', 'logs:read', 'logs:write'], ['profile:read']) },
  EXPDCODE: { status: 400, body: { code: 'device_code_expired', message: 'expired' } },
}
Object.defineProperties(state, {
  device: { get: () => devices[(state.deviceFinds.at(-1) ?? '').toUpperCase().replace(/[^A-Z]/g, '')] ?? devices.XMHTFKJH },
  find: {
    get: () => ({
      status: 200,
      body: {
        consent: decodeURIComponent(state.finds.at(-1) ?? '').includes('logs:write')
          ? { ...seedConsent(), scopes: ['profile:read', 'logs:write'], granted_scopes: ['profile:read'], code_page: true }
          : seedConsent(),
      },
    }),
  },
})
const port = Number(process.env.PORT || 5195)
fixture.listen(port, '127.0.0.1', () => console.log(`OAuth fixture API on http://127.0.0.1:${port}`))
