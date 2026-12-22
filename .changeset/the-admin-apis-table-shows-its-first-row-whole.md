---
"@skillcdn/web": patch
---

The self-hosting page shows the first row of the admin API's table whole: the request that reads the operator's lists, `GET /admin/v1/repositories[?kind=verified|featured|blocked]`, and what it does. The pipes of its query had cut the row into four cells, so the page showed the request up to the first pipe and nothing of what it does.
