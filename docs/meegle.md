# Meegle / Feishu Project (飞书项目) setup

pagemedic creates defect work items through the Meegle (Feishu Project) OpenAPI
using a **plugin identity**:

1. In Meegle, open the developer platform and create a plugin. Note its
   `plugin_id` and `plugin_secret`. Install the plugin in your space and grant it
   permission to create work items.
2. Find the `user_key` to create items as: click your avatar (bottom left),
   then double-click the small avatar in the popup to copy it.
3. Find your space's `project_key` (in the space URL or space settings) and the
   work item type key for defects (often `issue`).
4. Find the field keys you want filled in (space settings → work item types →
   fields): the rich-text description field, an optional severity / priority
   select field and its option values, and an optional attachment field.

```json
{
  "trackers": {
    "meegle": {
      "baseUrl": "https://project.feishu.cn",
      "pluginId": "env:MEEGLE_PLUGIN_ID",
      "pluginSecret": "env:MEEGLE_PLUGIN_SECRET",
      "userKey": "env:MEEGLE_USER_KEY",
      "projectKey": "your_project_key",
      "workItemTypeKey": "issue",
      "templateId": 123456,
      "fields": { "description": "description", "severity": "priority", "attachment": "attachment" },
      "severityOptions": { "critical": "0", "major": "1", "minor": "2", "trivial": "3" },
      "extraFields": [{ "field_key": "business", "field_value": "checkout" }]
    }
  }
}
```

What pagemedic calls (the paths below are under `{baseUrl}/open_api`):

| Step | Request |
|---|---|
| Token | `POST /authen/plugin_token` `{plugin_id, plugin_secret, type: 0}` → `data.token` (cached until it expires) |
| Create | `POST /{project_key}/work_item/create` with headers `X-PLUGIN-TOKEN`, `X-USER-KEY`, body `{work_item_type_key, name, template_id?, field_value_pairs}` → `data` is the new id |
| Attach | `POST /{project_key}/work_item/{type}/{id}/file/upload` (multipart: `file`, `field_key`) for `screenshot.png`, `page-log.txt`, `page-snapshot.json` |

Notes:

- The description is sent as markdown text. If your description field is a
  rich-text field that rejects plain text, map `fields.description` to a
  plain multi-line text field instead, or leave it out.
- The select value is sent as `{"value": "<option value>"}`.
- Failed attachment uploads do not fail the whole report; they come back as
  warnings, and the files stay in the local archive (`dataDir/reports/…`).
- These endpoints follow Meegle's public OpenAPI docs. **Verify them against
  your own space** with one test item before rolling out. Private deployments
  use their own `baseUrl`.
