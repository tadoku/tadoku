import type { SidebarsConfig } from "@docusaurus/plugin-content-docs";

const sidebar: SidebarsConfig = {
  apisidebar: [
    {
      type: "doc",
      id: "api/v1/tadoku-api-v-1",
    },
    {
      type: "category",
      label: "profile",
      items: [
        {
          type: "doc",
          id: "api/v1/me-get",
          label: "Returns the token's user",
          className: "api-method get",
        },
      ],
    },
    {
      type: "category",
      label: "logs",
      items: [
        {
          type: "doc",
          id: "api/v1/log-list",
          label: "Lists the user's logs, newest first",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/v1/log-create",
          label: "Adds a log",
          className: "api-method post",
        },
        {
          type: "doc",
          id: "api/v1/log-export",
          label: "Exports all of the user's logs",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/v1/log-options-get",
          label: "Lists the languages, activities and units a log can use",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/v1/log-score-preview",
          label: "Previews a log's scores without saving it",
          className: "api-method post",
        },
        {
          type: "doc",
          id: "api/v1/log-get",
          label: "Returns one of the user's logs",
          className: "api-method get",
        },
        {
          type: "doc",
          id: "api/v1/log-update",
          label: "Changes one of the user's logs",
          className: "api-method put",
        },
        {
          type: "doc",
          id: "api/v1/log-delete",
          label: "Deletes one of the user's logs",
          className: "api-method delete",
        },
        {
          type: "doc",
          id: "api/v1/log-contest-registrations-update",
          label: "Chooses which of the user's contest registrations a log counts toward",
          className: "api-method put",
        },
      ],
    },
    {
      type: "category",
      label: "contests",
      items: [
        {
          type: "doc",
          id: "api/v1/contest-registration-list",
          label: "Lists the user's registrations in ongoing contests",
          className: "api-method get",
        },
      ],
    },
  ],
};

export default sidebar.apisidebar;
