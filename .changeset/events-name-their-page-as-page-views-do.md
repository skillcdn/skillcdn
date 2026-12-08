---
"@skillcdn/web": patch
---

Analytics events report the same cleaned page address, title and referrer as page views. An event such as `sign_in_open` on the page of a private repository, or one sent on the consent page, went out with the browser's own URL, title and referrer, which the analytics script adds to every event it is not told otherwise; it now names its page as the last page view did (`/gh/-/-` for a private repository), and before the first view as `/-`, titled `-`. The script is told the same for the events it sends of its own. A deployment with analytics should also turn off the property's outbound-click, file-download and form-interaction measurement, as its setup in the deployment documentation now says.
