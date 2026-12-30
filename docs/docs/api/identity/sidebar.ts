import type { SidebarsConfig } from "@docusaurus/plugin-content-docs";

const sidebar: SidebarsConfig = {
  apisidebar: [
    {
      type: "doc",
      id: "api/identity/identity-api",
    },
    {
      type: "category",
      label: "identity",
      items: [
        {
          type: "doc",
          id: "api/identity/identity-registration-create",
          label: "Register an account and create a session",
          className: "api-method post",
        },
        {
          type: "doc",
          id: "api/identity/identity-login-create",
          label: "Log in or re-authenticate",
          className: "api-method post",
        },
        {
          type: "doc",
          id: "api/identity/identity-logout",
          label: "Revoke the current session and clear its cookie",
          className: "api-method post",
        },
        {
          type: "doc",
          id: "api/identity/identity-session-get",
          label: "Resolve the tenant account app and current account",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/identity/identity-recovery-create",
          label: "Request recovery without revealing account existence",
          className: "api-method post",
        },
        {
          type: "doc",
          id: "api/identity/identity-recovery-consume",
          label: "Consume a recovery token and redirect to Settings",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/identity/identity-profile-update",
          label: "Update profile; email changes require a recent login",
          className: "api-method patch",
        },
        {
          type: "doc",
          id: "api/identity/identity-password-update",
          label: "Update password after a recent login and revoke other sessions",
          className: "api-method put",
        },
        {
          type: "doc",
          id: "api/identity/identity-account-delete",
          label: "Delete the signed-in account after a recent login",
          className: "api-method post",
        },
        {
          type: "doc",
          id: "api/identity/identity-o-auth-app-list",
          label: "List the apps the signed-in account owns",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/identity/identity-o-auth-app-create",
          label: "Create an app; a server app's client secret is returned only here",
          className: "api-method post",
        },
        {
          type: "doc",
          id: "api/identity/identity-o-auth-app-find",
          label: "Find an app the signed-in account owns",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/identity/identity-o-auth-app-update",
          label: "Replace an active app's permissions and redirect URLs",
          className: "api-method put",
        },
        {
          type: "doc",
          id: "api/identity/identity-o-auth-app-delete",
          label: "Delete an app in any state, with its connections; logs it added are kept",
          className: "api-method delete",
        },
        {
          type: "doc",
          id: "api/identity/identity-o-auth-app-secret-regenerate",
          label: "Replace an active server app's client secret; connections are kept",
          className: "api-method post",
        },
        {
          type: "doc",
          id: "api/identity/identity-o-auth-connection-list",
          label: "List the apps connected to the signed-in account, suspended ones included",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/identity/identity-o-auth-connection-delete",
          label: "Remove an app's access to the signed-in account, ending all its tokens",
          className: "api-method delete",
        },
        {
          type: "doc",
          id: "api/identity/identity-o-auth-connection-allow-log-attribution",
          label: "Allow the app’s name to appear on future logs added through this connection",
          className: "api-method put",
        },
        {
          type: "doc",
          id: "api/identity/identity-o-auth-authorization-find",
          label: "Check an authorize request and describe the consent it needs",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/identity/identity-o-auth-authorization-decide",
          label: "Allow or deny an authorize request and get the location to send the browser to",
          className: "api-method post",
        },
        {
          type: "doc",
          id: "api/identity/identity-o-auth-device-find",
          label: "Check the code of a device sign-in and describe the consent it needs",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/identity/identity-o-auth-device-decide",
          label: "Allow or deny a device sign-in",
          className: "api-method post",
        },
      ],
    },
  ],
};

export default sidebar.apisidebar;
