---
"@lykomi/web-ui": patch
---

`useDataTable` now switches pagination and grouping off when they are turned off after the first render. Before this fix, a table that had rendered paged kept paging after `pageSize: false`. A list that switches to loading more rows on scroll therefore stayed at its old page size and put the new rows on pages nobody opened.
