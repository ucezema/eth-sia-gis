# build_map.R - R (leaflet) build of the Oromia SIA round 2 GIS.
#
#   Rscript R/build_map.R                                             # data/ogis_data.json -> site/r/index.html
#   Rscript R/build_map.R data/ogis_data_demo.json site/r/demo.html   # demo page
#
# The leaflet widget draws the base maps; the shared app/ogis.js adds the woreda layer, panels, legend,
# action list, search and shareable links. With pandoc installed the page is one self-contained file.
# Packages: leaflet, htmlwidgets, htmltools.

suppressPackageStartupMessages({ library(leaflet); library(htmlwidgets); library(htmltools) })
a <- commandArgs(trailingOnly = TRUE)
DATA <- if (length(a) >= 1) a[1] else "data/ogis_data.json"
OUT <- if (length(a) >= 2) a[2] else "site/r/index.html"

json <- paste(readLines(DATA, warn = FALSE, encoding = "UTF-8"), collapse = "")
demo <- grepl('"demo":true', json, fixed = TRUE)

app <- htmlDependency("ogis", "1.0", src = normalizePath("app"), script = "ogis.js", stylesheet = "ogis.css")

m <- leaflet(options = leafletOptions(zoomControl = TRUE, preferCanvas = FALSE)) |>
  addProviderTiles(providers$Esri.WorldGrayCanvas, group = "Light grey") |>
  addProviderTiles(providers$OpenStreetMap, group = "Streets (OpenStreetMap)") |>
  addProviderTiles(providers$Esri.WorldImagery, group = "Satellite") |>
  addLayersControl(baseGroups = c("Light grey", "Streets (OpenStreetMap)", "Satellite"),
                   position = "bottomright", options = layersControlOptions(collapsed = TRUE)) |>
  addScaleBar(position = "bottomleft") |>
  setView(39, 8, 6)
m$dependencies <- c(m$dependencies, list(app))
m <- prependContent(m, tags$script(HTML(paste0("var OGIS_DATA = ", json, ";"))))
m <- onRender(m, "function(el, x) { OGIS_init(this, OGIS_DATA); }")
m$sizingPolicy$defaultHeight <- "100vh"; m$sizingPolicy$browser$fill <- TRUE; m$sizingPolicy$padding <- 0

dir.create(dirname(OUT), recursive = TRUE, showWarnings = FALSE)
title <- paste0("Oromia polio SIA round 2 - GIS", if (demo) " (DEMO)" else "")
saveWidget(m, file = normalizePath(OUT, mustWork = FALSE), selfcontained = nzchar(Sys.which("pandoc")), title = title)
unlink(sub("\\.html$", "_files", OUT), recursive = TRUE)
cat(sprintf("saved %s (%.2f MB)\n", OUT, file.size(OUT) / 1e6))
