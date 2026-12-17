import type { SidebarsConfig } from "@docusaurus/plugin-content-docs";

const sidebar: SidebarsConfig = {
  apisidebar: [
    {
      type: "doc",
      id: "api/profile/profile-api",
    },
    {
      type: "category",
      label: "admin",
      items: [
        {
          type: "doc",
          id: "api/profile/users-list",
          label: "Lists all users (admin only)",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/profile/user-find-by-id",
          label: "Finds one user by ID (admin only)",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/profile/user-sign-ins-list",
          label: "Lists a user's sign-ins of the last 90 days (admin only)",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/profile/user-audit-events-list",
          label: "Lists the audit events by and on one user (admin only)",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/profile/account-deletion-create",
          label: "Request the deletion of a user's account (admin only)",
          className: "api-method post",
        },
        {
          type: "doc",
          id: "api/profile/user-display-name-update",
          label: "Change a user's display name (admin only)",
          className: "api-method put",
        },
        {
          type: "doc",
          id: "api/profile/user-contests-participating",
          label: "Lists the contests a user is registered for (admin only)",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/profile/user-contests-organizing",
          label: "Lists the contests a user organizes (admin only)",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/profile/profile-o-auth-app-list",
          label: "Lists every OAuth app (admin only)",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/profile/profile-o-auth-app-find",
          label: "Finds one OAuth app with its use and history (admin only)",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/profile/profile-o-auth-app-moderate",
          label: "Approves, suspends, unsuspends, rejects or deletes an OAuth app (admin only)",
          className: "api-method post",
        },
      ],
    },
  ],
};

export default sidebar.apisidebar;
