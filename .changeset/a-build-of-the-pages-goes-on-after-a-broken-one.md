---
"@skillcdn/web": patch
---

`skillcdn-web build` runs again over a build that was cut short. Such a build leaves the files of the package's own `public/` and none of the assets a build is known by, so the next one refused the directory as something other than a build until somebody removed it by hand. A directory that holds anything else is still left alone.
