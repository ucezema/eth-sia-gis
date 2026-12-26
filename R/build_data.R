# build_data.R - pulls the campaign dashboard and writes the Oromia GIS data (data/ogis_data.json).
# Same steps and output as python/build_data.py, written in R.
#
# Usage (from the project folder):
#   Rscript R/build_data.R                       # download the live dashboard from GitHub
#   Rscript R/build_data.R --zip index.zip       # use a local copy
#   Rscript R/build_data.R --demo --out data/ogis_data_demo.json   # simulated campaign values (marked DEMO)
#
# Packages: jsonlite, sf (install.packages(c("jsonlite", "sf")))

suppressPackageStartupMessages({ library(jsonlite); library(sf) })
sf_use_s2(FALSE)

args <- commandArgs(trailingOnly = TRUE)
arg <- function(name, default = NULL) { i <- match(name, args); if (is.na(i)) default else args[i + 1] }
DEMO <- "--demo" %in% args
ZIP <- arg("--zip")
OUT <- arg("--out", "data/ogis_data.json")
URL <- "https://github.com/ephi-ps/epsdv/raw/main/index.zip"
REGION <- "Oromia"

# ---------------------------------------------------------------- read the dashboard
if (is.null(ZIP)) { ZIP <- tempfile(fileext = ".zip"); download.file(URL, ZIP, mode = "wb", quiet = TRUE) }
html <- paste(readLines(unz(ZIP, "index.html"), warn = FALSE, encoding = "UTF-8"), collapse = "\n")
between <- function(txt, start, end) {        # text after `start` up to the first `end`
  i <- regexpr(start, txt, fixed = TRUE)[1] + nchar(start)
  rest <- substr(txt, i, nchar(txt))
  substr(rest, 1, regexpr(end, rest, fixed = TRUE)[1] - 1)
}
D <- fromJSON(between(html, "window.SIA_DATA = ", ";}catch(e){}"), simplifyVector = FALSE)
G <- fromJSON(between(html, "window.__GEO_D = ", ";\ntry{ var __GD"), simplifyVector = FALSE)
rm(html)

# ---------------------------------------------------------------- helpers
num <- function(x) if (is.numeric(x) && length(x) == 1) x else NA_real_
wmean <- function(v, w) { ok <- !is.na(v); if (!any(ok)) NA else round(sum(v[ok] * w[ok]) / sum(w[ok]), 1) }
ssum <- function(v) if (all(is.na(v))) NA else sum(v, na.rm = TRUE)
key <- function(z, n) paste(z, n, sep = "|")
nn <- function(x) if (is.null(x)) NA else x
feat_to_sf <- function(feats, tol) {           # list of GeoJSON features -> simplified sf
  fc <- list(type = "FeatureCollection", features = feats)
  s <- st_read(toJSON(fc, auto_unbox = TRUE, digits = NA), quiet = TRUE)
  st_simplify(s, dTolerance = tol, preserveTopology = TRUE)
}

cfg <- fromJSON("config/indicators.json", simplifyVector = FALSE)
xw <- read.csv("config/woreda_crosswalk_oromia.csv", stringsAsFactors = FALSE)
days <- unlist(D$days); nd <- length(days); covBar <- unlist(D$covBar)
W <- Filter(function(w) w$region == REGION, D$woredas)
xmap <- setNames(xw$map_pcode, key(xw$zone, xw$woreda))
xname <- setNames(xw$map_name, key(xw$zone, xw$woreda))
unmapped <- setdiff(sapply(W, function(w) key(w$zone, w$name)), names(xmap))
if (length(unmapped)) message("WARNING - woredas not in the crosswalk: ", paste(unmapped, collapse = ", "))
dist0 <- Filter(function(r) r$region == REGION, D$distribution$records)
names(dist0) <- sapply(dist0, function(r) key(r$zone, r$woreda))
dist <- setNames(lapply(seq_len(nrow(xw)), function(i) dist0[[key(xw$dist_zone[i], xw$dist_woreda[i])]]), key(xw$zone, xw$woreda))
# The dashboard repeats the latest cumulative values on days not reached yet. A day counts as reported once any
# woreda (any region) has a daily tally / monitoring value for it, or 5% of woredas have supervision visits.
cnt <- function(i, f) sum(sapply(D$woredas, function(w) !is.null(w$d) && i <= length(w$d) && is.numeric(w$d[[i]][[f]])))
rep_day <- sapply(seq_len(nd), function(i) cnt(i, "vaxD") + cnt(i, "imInD") + cnt(i, "imOutD") > 0 || cnt(i, "supTeamsD") >= 0.05 * length(D$woredas))
LAST <- if (any(rep_day)) max(which(rep_day)) else 0      # 1-based; 0 = nothing reported yet
ok_day <- seq_len(nd) <= LAST
hfn <- table(sapply(Filter(function(h) h$region == REGION, D$hfMaster), function(h) key(h$zone, h$woreda)))

# ---------------------------------------------------------------- group dashboard woredas into map units
wk <- sapply(W, function(w) key(w$zone, w$name))
upc <- xmap[wk]
set.seed(7)
units <- list()
for (pc in unique(na.omit(upc))) {
  ws <- W[which(upc == pc)]
  teams <- sapply(ws, function(w) nn(w$planTeams)); teams[is.na(teams)] <- 0
  v <- list(planTeams = sum(teams))
  dr <- Filter(Negate(is.null), lapply(ws, function(w) dist[[key(w$zone, w$name)]]))
  vial <- function(r, k) sum(unlist(r[[k]][c("Number of bOPV Vial", "Number of nOPV2 Vial")]), na.rm = TRUE)
  al <- sum(sapply(dr, vial, k = "alloc")); de <- sum(sapply(dr, vial, k = "deliv"))
  v$vials <- if (al > 0) al else NA
  v$delivPct <- if (al > 0) round(100 * de / al, 1) else NA
  hubs <- unlist(lapply(dr, function(r) r$hub))
  v$hub <- if (length(hubs)) names(sort(table(hubs), decreasing = TRUE))[1] else NA
  day <- function(w, i) if (!is.null(w$d) && i <= length(w$d)) w$d[[i]] else list()
  dd <- function(f) lapply(seq_len(nd), function(i) sapply(ws, function(w) num(day(w, i)[[f]])))
  cut <- function(x, ok = ok_day) { x[!ok] <- NA; x }
  tg <- sapply(ws, function(w) nn(w$tgt)); v$tgt <- if (sum(tg, na.rm = TRUE) > 0) sum(tg, na.rm = TRUE) else NA
  v$vaxCum <- cut(sapply(dd("vax"), ssum))
  v$vaxDay <- cut(sapply(dd("vaxD"), ssum), ok_day & !is.na(v$vaxCum))
  v$tgtDay <- round(sapply(dd("tgtD"), function(x) sum(x, na.rm = TRUE)))
  v$tgtDay[v$tgtDay == 0] <- NA
  # cumulative coverage = vaccinated so far / total target; daily coverage = vaccinated that day / daily target
  v$cov <- ifelse(is.na(v$vaxCum), NA, round(100 * v$vaxCum / v$tgt, 1))
  v$covDay <- ifelse(is.na(v$vaxCum) | is.na(v$tgtDay), NA, round(100 * ifelse(is.na(v$vaxDay), 0, v$vaxDay) / v$tgtDay, 1))
  adm <- ok_day & !is.na(v$vaxCum)
  v$imIn <- cut(sapply(dd("imIn"), wmean, w = teams))
  v$imOut <- cut(sapply(dd("imOut"), wmean, w = teams))
  v$wast <- cut(sapply(dd("wast"), wmean, w = teams), adm)
  for (f in c("ref", "zerodose", "zdVax", "undervax", "uvcVax", "afp", "aefi", "afpD", "aefiD")) v[[f]] <- cut(sapply(dd(f), ssum), adm)
  v$reachPct <- cut(sapply(seq_len(nd), function(i) {
    rs <- lapply(ws, function(w) day(w, i)$reach)
    a <- sum(sapply(rs, function(r) if (length(r) == 2 && !is.null(r[[1]])) r[[1]] else 0))
    b <- sum(sapply(rs, function(r) if (length(r) == 2 && !is.null(r[[2]])) r[[2]] else 0))
    has <- any(sapply(ws, function(w) { d <- day(w, i); (!is.null(d$supD) && d$supD > 0) || !is.null(d$sup) }))
    if (b > 0 && has) round(100 * a / b, 1) else NA }))
  pr <- lapply(seq_len(nd), function(i) if (i <= LAST) lapply(ws, function(w) day(w, i)$priority) else list())
  v$priority <- sapply(pr, function(ps) { lv <- unlist(lapply(ps, function(p) if (!is.null(p$level) && p$level > 0) p$level)); if (length(lv)) min(lv) else NA })
  action <- lapply(pr, function(ps) { a <- unique(unlist(lapply(ps, function(p) if (!is.null(p$action) && nzchar(p$action)) p$action))); if (length(a)) paste(a, collapse = "; ") else NA })
  if (DEMO) {                                  # simulated values, never published as real data
    pace <- runif(1, .75, 1.12); imb <- runif(1, 0, 9); sup <- runif(1, .25, 1)
    v$cov <- cummax(round(pmin(110, covBar * pace + runif(nd, -6, 6)), 1))
    T <- if (is.na(v$tgt)) 5000 else v$tgt; td <- ifelse(is.na(v$tgtDay), T / 4, v$tgtDay)
    v$vaxCum <- round(v$cov * T / 100); v$vaxDay <- c(v$vaxCum[1], diff(v$vaxCum)); v$covDay <- round(100 * v$vaxDay / td, 1)
    v$imIn <- round(pmax(0, imb + runif(nd, -2, 3)), 1); v$imOut <- round(pmax(0, imb * 1.3 + runif(nd, -2, 4)), 1)
    v$wast <- round(runif(nd, 5, 26), 1); v$reachPct <- round(pmin(100, sup * 60 * seq_len(nd) / nd + runif(nd, 0, 10)), 1)
    v$ref <- cumsum(sample(c(0, 0, 1, 3, 8, 20), nd, TRUE)); v$zerodose <- cumsum(sample(c(0, 2, 5, 15, 40), nd, TRUE))
    v$undervax <- cumsum(sample(c(0, 3, 10, 25, 60), nd, TRUE))
    v$zdVax <- round(v$zerodose * .9); v$uvcVax <- round(v$undervax * .92)
    v$afpD <- as.numeric(runif(nd) < .03); v$aefiD <- as.numeric(runif(nd) < .02); v$afp <- cumsum(v$afpD); v$aefi <- cumsum(v$aefiD)
    v$priority <- ifelse(v$cov < covBar - 15 | v$imIn > 10, 1, ifelse(v$cov < covBar - 5, 2, ifelse(v$cov < covBar | v$imIn > 5, 3, 4)))
    v$delivPct <- round(sample(c(runif(1, 30, 89), runif(1, 90, 100), 100), 1), 1)
  }
  zs <- unique(sapply(ws, function(w) w$zone))
  units[[pc]] <- list(id = pc, name = unname(xname[wk[which(upc == pc)][1]]), zones = I(zs),
                      woredas = I(sapply(ws, function(w) w$name)), v = v, action = action,
                      hfs = sum(sapply(ws, function(w) { k <- key(w$zone, w$name); if (k %in% names(hfn)) hfn[[k]] else 0 })))
}

# ---------------------------------------------------------------- geometry
inreg <- function(fs) Filter(function(f) identical(f$properties$region, REGION), fs)
wf <- inreg(G$woreda$features); zf <- inreg(G$zone$features)
wsf <- feat_to_sf(wf, 0.002); zsf <- feat_to_sf(zf, 0.003)
pick <- rbind(wsf[wsf$p3 %in% names(units), c("p3", "geometry")],
              setNames(zsf[zsf$p2 %in% names(units), c("p2", "geometry")], c("p3", "geometry")))
geo <- st_sf(id = pick$p3, name = sapply(pick$p3, function(p) units[[p]]$name), geometry = st_geometry(pick))
shager <- "ET0420" %in% names(units)
oth <- wsf[!(wsf$p3 %in% names(units)) & !(shager & wsf$p2 == "ET0420"), "name"]
reg <- feat_to_sf(Filter(function(f) f$properties$name == REGION, G$region$features), 0.003)["name"]
gj <- function(s) fromJSON(sf_geojson <- {
  f <- tempfile(fileext = ".geojson"); st_write(s, f, quiet = TRUE, driver = "GeoJSON"); paste(readLines(f, warn = FALSE), collapse = "") },
  simplifyVector = FALSE)

pts <- list()
for (k in c("Supervision" = "points", "Social mobilization" = "smPoints", "Independent monitoring" = "imPoints")) {
  nm <- names(which(c("Supervision" = "points", "Social mobilization" = "smPoints", "Independent monitoring" = "imPoints") == k))
  P <- Filter(function(p) !is.null(p) && (is.null(p$region) || p$region == REGION) && is.numeric(p$lat) && is.numeric(p$lon), D[[k]])
  pts[[nm]] <- lapply(P, function(p) p[intersect(names(p), c("lat", "lon", "day", "zone", "woreda", "level", "agency", "kind", "hh", "reluctance", "hf"))])
}
U <- unname(units)
U <- U[order(sapply(U, function(u) u$zones[1]), sapply(U, function(u) u$name))]
dkeys <- unlist(lapply(cfg$indicators, function(i) if (i$kind == "daily") i$key))
camp <- any(sapply(U, function(u) any(!is.na(unlist(u$v[dkeys])))))
admin <- any(sapply(U, function(u) any(!is.na(u$v$vaxCum))))
out <- list(
  meta = list(title = "Oromia polio SIA round 2 - GIS", region = REGION, round = D$round, processedAt = D$processedAt,
              campaignStarted = camp, adminReported = admin, lastDay = LAST - 1, demo = DEMO, source = URL, woredas = length(W), mapUnits = length(U),
              unmapped = I(unmapped), covBar = I(covBar)),
  days = I(days), indicators = cfg$indicators, groups = cfg$groups, units = U,
  geo = gj(geo), zones = gj(zsf["name"]), region = gj(reg)$features[[1]], points = pts, others = gj(oth),
  hubs = D$distribution$centerHub$hubs)
writeLines(toJSON(out, auto_unbox = TRUE, na = "null", null = "null", digits = NA), OUT, useBytes = TRUE)
cat(sprintf("%d woredas -> %d map units | last reported day: %d | campaign data: %s | admin: %s | demo: %s | %.2f MB -> %s\n",
            length(W), length(U), LAST, camp, admin, DEMO, file.size(OUT) / 1e6, OUT))
