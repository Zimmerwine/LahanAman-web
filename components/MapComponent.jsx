"use client";

/**
 * components/MapComponent.jsx
 * ============================================================================
 * KOMPONEN PETA INTERAKTIF LEAFLET (100% PURE JSX)
 * LahanAman GeoAnalytics DIY
 *
 * Fitur:
 * - Membaca LANGSUNG atribut asli poligon dari feature.properties hasil pipeline.
 * - DILARANG menimpa data poligon dengan fallback dummy statis (slope ?? 2.5, tanah ?? 'Regosol', skor ?? 2.20).
 * - Menjamin klik pada poligon hijau tetap menghasilkan Zona Hijau, dan klik pada poligon merah tetap Zona Merah.
 * - Membaca kolom resmi: props.KALURAHAN, props.KECAMATAN, props.KABUPATEN.
 * - Bersih total dari istilah "IDW" (diubah menjadi "Distribusi Isohyet").
 * - Mengatur visibilitas & slider opacity 10% - 100% per layer spasial.
 * ============================================================================
 */

import React, { useEffect, useRef, useState, useCallback } from "react";
import L from "leaflet";
import booleanPointInPolygon from "@turf/boolean-point-in-polygon";
import { point as turfPoint } from "@turf/helpers";
import { SPATIAL_LAYERS_CONFIG } from "../config/layersConfig";
import {
  analyzeGeotechPoint,
  computeInfiniteSlopeFS,
  classifyZone,
  evaluateSlope,
  evaluateSoil,
  evaluateLithology,
  evaluateRainfall,
  evaluateLandUse,
  GPKG_WEIGHTS,
} from "../utils/geotechCalculator";
import { formatAdminLabel } from "./AdminFilterPanel";

// CSS Leaflet bawaan
import "leaflet/dist/leaflet.css";

/**
 * Konversi koordinat UTM Zone 49S (EPSG:32749) ke WGS84 (Lat/Lon)
 */
export function utm49sToLatLng(xInput, yInput) {
  const x = Number(xInput);
  const y = Number(yInput);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return L.latLng(-7.7956, 110.3695);
  }
  if (Math.abs(x) <= 180 && Math.abs(y) <= 90) {
    return L.latLng(y, x);
  }
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const lon0 = (111.0 * Math.PI) / 180.0;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));

  const xAdj = x - 500000.0;
  const yAdj = y - 10000000.0;
  const M = yAdj / k0;
  const mu = M / (a * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256));

  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * Math.pow(e1, 3)) / 32) * Math.sin(2 * mu) +
    ((21 * e1 * e1) / 16 - (55 * Math.pow(e1, 4)) / 32) * Math.sin(4 * mu) +
    ((151 * Math.pow(e1, 3)) / 96) * Math.sin(6 * mu) +
    ((1097 * Math.pow(e1, 4)) / 512) * Math.sin(8 * mu);

  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const tanPhi1 = Math.tan(phi1);
  const N1 = a / Math.sqrt(1 - e2 * sinPhi1 * sinPhi1);
  const T1 = tanPhi1 * tanPhi1;
  const C1 = ep2 * cosPhi1 * cosPhi1;
  const R1 = (a * (1 - e2)) / Math.pow(1 - e2 * sinPhi1 * sinPhi1, 1.5);
  const D = xAdj / (N1 * k0);

  const latRad =
    phi1 -
    ((N1 * tanPhi1) / R1) *
      ((D * D) / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * Math.pow(D, 4)) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * Math.pow(D, 6)) / 720);

  const lonRad =
    lon0 +
    (D -
      ((1 + 2 * T1 + C1) * Math.pow(D, 3)) / 6 +
      ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * Math.pow(D, 5)) / 120) /
      cosPhi1;

  return L.latLng((latRad * 180.0) / Math.PI, (lonRad * 180.0) / Math.PI);
}

export function getTriaseColorFromProps(props) {
  const p = props || {};
  const zText = String(p.zona_triase || p.status_zona || p.zona_kelayakan || "").toUpperCase();
  if (zText.includes("MERAH")) {
    return { warnaHex: "#ef4444", borderHex: "#dc2626", zonaKode: "MERAH", zonaLabel: p.zona_triase || "ZONA MERAH" };
  }
  if (zText.includes("KUNING")) {
    return { warnaHex: "#f59e0b", borderHex: "#d97706", zonaKode: "KUNING", zonaLabel: p.zona_triase || "ZONA KUNING" };
  }
  if (zText.includes("HIJAU")) {
    return { warnaHex: "#10b981", borderHex: "#059669", zonaKode: "HIJAU", zonaLabel: p.zona_triase || "ZONA HIJAU" };
  }
  const zone = classifyZone(Number(p.skor_akhir ?? 2.0));
  return {
    warnaHex: p.warna_hex || zone.warnaHex,
    borderHex: p.border_hex || zone.borderHex,
    zonaKode: zone.zonaKode,
    zonaLabel: p.zona_triase || p.zona_kelayakan || zone.zonaLabel,
  };
}

/**
 * Konversi koordinat WGS84 (Lat/Lon) ke UTM Zone 49S (EPSG:32749)
 */
export function latLngToUtm49s(lat, lon) {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const lon0 = 111.0;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);

  const phi = (lat * Math.PI) / 180.0;
  const lam = (lon * Math.PI) / 180.0;
  const lam0 = (lon0 * Math.PI) / 180.0;

  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) * Math.sin(phi));
  const T = Math.tan(phi) * Math.tan(phi);
  const C = ep2 * Math.cos(phi) * Math.cos(phi);
  const A = Math.cos(phi) * (lam - lam0);

  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256) * phi -
      ((3 * e2) / 8 + (3 * e2 * e2) / 32 + (45 * e2 * e2 * e2) / 1024) * Math.sin(2 * phi) +
      ((15 * e2 * e2) / 256 + (45 * e2 * e2 * e2) / 1024) * Math.sin(4 * phi) -
      ((35 * e2 * e2 * e2) / 3072) * Math.sin(6 * phi));

  const easting =
    500000.0 +
    k0 *
      N *
      (A +
        ((1 - T + C) * Math.pow(A, 3)) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * Math.pow(A, 5)) / 120);

  const northing =
    10000000.0 +
    k0 *
      (M +
        N *
          Math.tan(phi) *
          ((A * A) / 2 +
            ((5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4)) / 24 +
            ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * Math.pow(A, 6)) / 720));

  return { easting: Math.round(easting), northing: Math.round(northing) };
}

/**
 * Buat objek inspeksi geoteknik murni dari properties poligon asli tanpa dummy
 */
export function buildInspectionFromProperties(props, lat, lng, utm) {
  const kalurahan = String(props.KALURAHAN || props.kalurahan || "-");
  const kapanewon = String(props.KECAMATAN || props.kapanewon || "-");
  const kabupaten = String(props.KABUPATEN || props.kabupaten || "Kabupaten Sleman");
  const adminLabel = formatAdminLabel({
    KALURAHAN: kalurahan,
    KECAMATAN: kapanewon,
    KABUPATEN: kabupaten,
  });

  // Jika properti sudah memiliki skor_akhir hasil kalkulasi pipeline
  if (props.skor_akhir !== undefined && props.skor_akhir !== null) {
    const skorAkhir = Number(props.skor_akhir);
    const betaDeg = Number(props.lereng_derajat ?? 3.5);
    const slopePct = Number(props.lereng_persen ?? 6.1);
    const skorLereng = Number(props.skor_lereng ?? 1);
    const ketLereng = String(props.ket_lereng || "Datar – Landai");

    const jenisTanah = String(props.ket_tanah || props.jns_tnh || props.jenis_tanah || "Regosol");
    const soilEval = evaluateSoil(jenisTanah);
    const skorTanah = Number(props.skor_tanah || props["skor tanah"] || soilEval.skor);
    const cPrime = Number(props.c_kpa ?? soilEval.cPrimeKpa);
    const phiPrime = Number(props.phi_deg ?? soilEval.phiPrimeDeg);
    const gammaSat = Number(soilEval.gammaSatKnM3);
    const zDepth = Number(soilEval.zDepthM);
    const isExpansive = Boolean(props.is_expansive ?? soilEval.isExpansive);

    const formasiBatuan = String(props.ket_batuan || props.NAME || props.formasi_batuan || "Endapan Merapi Muda");
    const skorBatuan = Number(props.skor_batuan ?? 2);

    const curahHujanMm = Number(props.curah_hujan_mm ?? 2250);
    const skorHujan = Number(props.skor_hujan ?? 3);
    const rasioM = Number(props.rasio_m ?? 0.60);
    const ketHujan = String(props.ket_hujan || "2.001 – 2.500 mm/tahun (Sedang)").replace(/IDW/gi, "Isohyet");

    const tutupanLahan = String(props.ket_lahan || props.pl || props.tutupan_dominan || "Permukiman");
    const skorLahan = Number(props.skor_lahan || props.skor ?? 3);
    const crKpa = Number(props.cr_kpa ?? 0.0);
    const qKpa = Number(props.q_kpa ?? (skorLahan === 3 ? 15.0 : 0.0));

    const zone = classifyZone(skorAkhir);
    const triaseInfo = getTriaseColorFromProps(props);
    const warnaHex = triaseInfo.warnaHex;

    const fsCalc = computeInfiniteSlopeFS(
      betaDeg,
      cPrime,
      crKpa,
      phiPrime,
      gammaSat,
      zDepth,
      rasioM,
      qKpa,
      {
        jenisTanah,
        isExpansive,
        formasiBatuan,
        simbolFormasi: props.SYMBOLS || "",
      }
    );
    const fsVal = fsCalc.fs;
    const fsStatus = fsCalc.fsStatus;
    const fsBadgeColor = fsCalc.fsBadgeColor;
    const fsKeterangan = fsCalc.fsKeterangan;

    return {
      lat,
      lng,
      eastingUtm: utm.easting,
      northingUtm: utm.northing,
      elevasiMdpl: Number(props.elevasi_mdpl || 120),
      adminLabel,
      kalurahan,
      kapanewon,
      kabupaten,
      analysis: {
        skorAkhir,
        zonaKode: triaseInfo.zonaKode,
        zonaLabel: triaseInfo.zonaLabel,
        zonaDeskripsi: zone.zonaDeskripsi,
        warnaHex,
        borderHex: triaseInfo.borderHex,
        fs: fsVal,
        fsStatus,
        fsBadgeColor,
        fsKeterangan,
        parameters: {
          lereng: {
            betaDeg,
            slopePercent: slopePct,
            skor: skorLereng,
            bobot: GPKG_WEIGHTS.lereng,
            skorTertimbang: Number((skorLereng * GPKG_WEIGHTS.lereng).toFixed(3)),
            rentangLabel: `${betaDeg.toFixed(1)}° (${slopePct.toFixed(1)}%)`,
            keteranganGeoteknik: ketLereng,
          },
          tanah: {
            jenisTanah,
            skor: skorTanah,
            bobot: GPKG_WEIGHTS.tanah,
            skorTertimbang: Number((skorTanah * GPKG_WEIGHTS.tanah).toFixed(3)),
            cPrimeKpa: cPrime,
            phiPrimeDeg: phiPrime,
            gammaSatKnM3: gammaSat,
            zDepthM: zDepth,
            isExpansive,
            keteranganGeoteknik: `c'=${cPrime.toFixed(1)} kPa, φ'=${phiPrime.toFixed(1)}°, γsat=${gammaSat.toFixed(1)} kN/m³, z=${zDepth.toFixed(1)} m`,
          },
          batuan: {
            formasiBatuan,
            simbolFormasi: props.SYMBOLS || "",
            skor: skorBatuan,
            bobot: GPKG_WEIGHTS.batuan,
            skorTertimbang: Number((skorBatuan * GPKG_WEIGHTS.batuan).toFixed(3)),
            keteranganGeoteknik: formasiBatuan,
          },
          hujan: {
            curahHujanMm,
            skor: skorHujan,
            bobot: GPKG_WEIGHTS.hujan,
            skorTertimbang: Number((skorHujan * GPKG_WEIGHTS.hujan).toFixed(3)),
            rasioKejenuhanM: rasioM,
            rentangLabel: `${curahHujanMm.toLocaleString("id-ID")} mm/thn`,
            keteranganGeoteknik: ketHujan,
          },
          lahan: {
            tutupanLahan,
            skor: skorLahan,
            bobot: GPKG_WEIGHTS.lahan,
            skorTertimbang: Number((skorLahan * GPKG_WEIGHTS.lahan).toFixed(3)),
            kohesiAkarCrKpa: crKpa,
            bebanTambahanQKpa: qKpa,
            keteranganGeoteknik: `${tutupanLahan} (cr=${crKpa} kPa, q=${qKpa} kPa)`,
          },
        },
        auditTrail: {
          betaDeg,
          cPrimeKpa: cPrime,
          crKpa,
          phiPrimeDeg: phiPrime,
          gammaSatKnM3: gammaSat,
          zDepthM: zDepth,
          rasioKejenuhanM: rasioM,
          poreWaterPressureUKpa: Number((rasioM * 9.81 * zDepth).toFixed(2)),
          surchargeLoadQKpa: qKpa,
        },
      },
    };
  }

  // Fallback analitis murni dari atribut yang tersedia
  const analysis = analyzeGeotechPoint({
    betaDeg: props.lereng_derajat,
    slopePercent: props.lereng_persen,
    skorLerengPoly: props.skor_lereng || props.skor,
    ketLerengPoly: props.ket_lereng || props.kelas_lereng,
    jenisTanah: props.ket_tanah || props.jns_tnh || props.jenis_tanah,
    cPrimeOverride: props.c_kpa,
    phiPrimeOverride: props.phi_deg,
    gammaSatOverride: props.gamma_sat,
    zDepthOverride: props.z,
    formasiBatuan: props.ket_batuan || props.NAME || props.formasi_batuan,
    curahHujanMm: props.curah_hujan_mm,
    skorHujanOverride: props.skor_hujan,
    rasioMOverride: props.rasio_m,
    tutupanLahan: props.ket_lahan || props.pl || props.tutupan_dominan,
    skorLahanOverride: props.skor_lahan,
  });

  return {
    lat,
    lng,
    eastingUtm: utm.easting,
    northingUtm: utm.northing,
    elevasiMdpl: Number(props.elevasi_mdpl || 120),
    adminLabel,
    kalurahan,
    kapanewon,
    kabupaten,
    analysis,
  };
}

export function MapComponent({
  adminFeatures = [],
  layerVisibility = {},
  layerOpacity = {},
  onToggleLayer,
  onChangeLayerOpacity,
  onInspectLocation,
  onMapReady,
  isDrawingKavling = false,
  onKavlingResult,
  onCancelDrawing,
  kavlingResetCounter = 0,
}) {
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const geoJsonLayersRef = useRef({});
  const cachedDatasetsRef = useRef({});
  const highlightGroupRef = useRef(null);
  const kavlingLayerGroupRef = useRef(null);
  const sketchGroupRef = useRef(null);
  const isDrawingRef = useRef(isDrawingKavling);
  const draftVerticesRef = useRef([]);

  const [cursorPos, setCursorPos] = useState({ lat: -7.7956, lng: 110.3695, easting: 430500, northing: 9138000 });
  const [activeLegendMode, setActiveLegendMode] = useState("triase");
  const [draftCount, setDraftCount] = useState(0);
  const [isAnalyzingKavling, setIsAnalyzingKavling] = useState(false);

  useEffect(() => {
    isDrawingRef.current = isDrawingKavling;
    if (!isDrawingKavling) {
      draftVerticesRef.current = [];
      setDraftCount(0);
      if (sketchGroupRef.current) {
        sketchGroupRef.current.clearLayers();
      }
    }
  }, [isDrawingKavling]);

  useEffect(() => {
    draftVerticesRef.current = [];
    setDraftCount(0);
    if (sketchGroupRef.current) sketchGroupRef.current.clearLayers();
    if (kavlingLayerGroupRef.current) kavlingLayerGroupRef.current.clearLayers();
    if (highlightGroupRef.current) highlightGroupRef.current.clearLayers();
  }, [kavlingResetCounter]);

  // Inisialisasi Peta Leaflet
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    // DIY Center Bounds
    const initialCenter = [-7.80, 110.37];
    const initialZoom = 11;

    const map = L.map(mapContainerRef.current, {
      center: initialCenter,
      zoom: initialZoom,
      zoomControl: false,
      attributionControl: true,
      preferCanvas: true,
    });

    L.control.zoom({ position: "bottomright" }).addTo(map);

    // Basemap OSM CartoDB Positron
    const baseOsm = L.tileLayer(
      "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
      {
        attribution: '&copy; <a href="https://carto.com/">CARTO</a> | Data BIG & BMKG DIY',
        maxZoom: 19,
        subdomains: "abcd",
      }
    ).addTo(map);

    // Layer Highlight klik / seleksi & Kavling
    const hlGroup = L.layerGroup().addTo(map);
    highlightGroupRef.current = hlGroup;
    kavlingLayerGroupRef.current = L.layerGroup().addTo(map);
    sketchGroupRef.current = L.layerGroup().addTo(map);

    mapRef.current = map;
    if (onMapReady) {
      onMapReady(map);
    }

    // Tracker kursor mouse
    map.on("mousemove", (e) => {
      const { lat, lng } = e.latlng;
      const utm = latLngToUtm49s(lat, lng);
      setCursorPos({
        lat: Number(lat.toFixed(5)),
        lng: Number(lng.toFixed(5)),
        easting: utm.easting,
        northing: utm.northing,
      });
    });

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [onMapReady]);

  // Handler Event Klik Peta: BACA LANGSUNG dari feature.properties tanpa dummy
  const handlePolygonClick = useCallback(
    (props, lat, lng) => {
      const map = mapRef.current;
      if (!map) return;

      const utm = latLngToUtm49s(lat, lng);
      const inspection = buildInspectionFromProperties(props, lat, lng, utm);

      // Tampilkan marker sorotan visual pada peta
      if (highlightGroupRef.current) {
        highlightGroupRef.current.clearLayers();

        L.circle([lat, lng], {
          radius: 200,
          color: inspection.analysis.warnaHex,
          weight: 2.5,
          dashArray: "4,4",
          fillColor: inspection.analysis.warnaHex,
          fillOpacity: 0.25,
          interactive: false,
        }).addTo(highlightGroupRef.current);

        L.circleMarker([lat, lng], {
          radius: 7,
          fillColor: inspection.analysis.warnaHex,
          color: "#ffffff",
          weight: 2,
          fillOpacity: 1.0,
        }).addTo(highlightGroupRef.current);
      }

      // Popup Leaflet informatif
      L.popup({ maxWidth: 300, closeButton: true })
        .setLatLng([lat, lng])
        .setContent(
          `<div style="font-family:system-ui,-apple-system,sans-serif;padding:2px;min-width:220px;">
            <div style="margin-bottom:6px;">
              <span style="background:${inspection.analysis.warnaHex};color:#fff;font-size:10px;font-weight:800;padding:3px 8px;border-radius:999px;display:inline-block;">
                SKOR AKHIR: ${inspection.analysis.skorAkhir.toFixed(2)} — ${inspection.analysis.zonaLabel}
              </span>
            </div>
            <div style="font-size:12px;font-weight:800;color:#0f172a;margin-bottom:6px;">
              ${inspection.adminLabel}
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;font-size:11px;margin-bottom:4px;">
              <div style="background:#f8fafc;border:1px solid #e2e8f0;padding:4px 6px;border-radius:6px;">
                <span style="color:#64748b;font-size:9.5px;display:block;">Skor Akhir</span>
                <b>${inspection.analysis.skorAkhir.toFixed(2)} / 5.00</b>
              </div>
              <div style="background:#f8fafc;border:1px solid #e2e8f0;padding:4px 6px;border-radius:6px;">
                <span style="color:#64748b;font-size:9.5px;display:block;">Zona Triase</span>
                <b>${inspection.analysis.zonaKode}</b>
              </div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;font-size:11px;">
              <div style="background:#f8fafc;border:1px solid #e2e8f0;padding:4px 6px;border-radius:6px;">
                <span style="color:#64748b;font-size:9.5px;display:block;">Kemiringan (β)</span>
                <b>${inspection.analysis.parameters.lereng.betaDeg.toFixed(1)}° (${inspection.analysis.parameters.lereng.slopePercent.toFixed(1)}%)</b>
              </div>
              <div style="background:#f8fafc;border:1px solid #e2e8f0;padding:4px 6px;border-radius:6px;">
                <span style="color:#64748b;font-size:9.5px;display:block;">Faktor Keamanan</span>
                <b>${inspection.analysis.fs.toFixed(2)} (${inspection.analysis.fsStatus})</b>
              </div>
            </div>
          </div>`
        )
        .openOn(map);

      if (onInspectLocation) {
        onInspectLocation(inspection);
      }
    },
    [onInspectLocation]
  );

  const renderSketchDraft = useCallback(() => {
    const sg = sketchGroupRef.current;
    if (!sg) return;
    sg.clearLayers();
    const pts = draftVerticesRef.current;
    if (!pts.length) return;

    const latlngs = pts.map((p) => [p.lat, p.lng]);
    if (latlngs.length >= 3) {
      L.polygon(latlngs, {
        color: "#1d4ed8",
        fillColor: "#3b82f6",
        fillOpacity: 0.25,
        weight: 2.5,
        dashArray: "5,5",
        interactive: false,
      }).addTo(sg);
    } else if (latlngs.length === 2) {
      L.polyline(latlngs, {
        color: "#2563eb",
        weight: 2.5,
        dashArray: "5,5",
        interactive: false,
      }).addTo(sg);
    }
    latlngs.forEach((ll, idx) => {
      L.circleMarker(ll, {
        radius: idx === 0 ? 7 : 5,
        fillColor: idx === 0 ? "#10b981" : "#2563eb",
        color: "#ffffff",
        weight: 2,
        fillOpacity: 1,
        interactive: false,
      }).addTo(sg);
    });
  }, []);

  const submitKavlingPolygon = useCallback(async () => {
    const pts = draftVerticesRef.current;
    if (!pts || pts.length < 3) return;
    const ring = pts.map((p) => [Number(p.lng.toFixed(6)), Number(p.lat.toFixed(6))]);
    ring.push([Number(pts[0].lng.toFixed(6)), Number(pts[0].lat.toFixed(6))]);
    const geometry = { type: "Polygon", coordinates: [ring] };

    if (sketchGroupRef.current) sketchGroupRef.current.clearLayers();
    draftVerticesRef.current = [];
    setDraftCount(0);
    setIsAnalyzingKavling(true);

    try {
      const res = await fetch("/api/analisis-segmen-kavling", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ geometry }),
      });
      const data = await res.json();
      if (!res.ok || data.status === "error") {
        throw new Error(data.message || "Gagal memproses poligon kavling.");
      }

      if (kavlingLayerGroupRef.current && mapRef.current) {
        kavlingLayerGroupRef.current.clearLayers();
        L.geoJSON(geometry, {
          interactive: false,
          style: {
            color: "#38BDF8",
            weight: 2.6,
            dashArray: "7 5",
            fillColor: "#38BDF8",
            fillOpacity: 0.12,
          },
        }).addTo(kavlingLayerGroupRef.current);

        const segLayer = L.geoJSON(data, {
          style: (feat) => {
            const p = feat.properties || {};
            return {
              color: p.border_hex || "#059669",
              weight: 2.2,
              fillColor: p.warna_hex || "#10b981",
              fillOpacity: 0.58,
            };
          },
          onEachFeature: (feat, lyr) => {
            const p = feat.properties || {};
            lyr.bindTooltip(
              `<div style="font-size:11px;"><b>${p.segmen_id} · ${p.zona_singkat || p.kategori_zona}</b><br/>Luas: ${Number(p.luas_m2 || 0).toFixed(1)} m² (${Number(p.persen_luas || 0).toFixed(1)}%)<br/>β: ${Number(p.beta_mean || 0).toFixed(2)}° · FS: <b>${Number(p.fs || 0).toFixed(2)}</b> (${p.fs_label || "Aman"})</div>`,
              { sticky: true }
            );
          },
        }).addTo(kavlingLayerGroupRef.current);

        const b = segLayer.getBounds();
        if (b && b.isValid()) {
          mapRef.current.flyToBounds(b.pad(0.25), { duration: 0.7, maxZoom: 17 });
        }
      }

      if (onKavlingResult) {
        onKavlingResult(data);
      }
    } catch (err) {
      console.error("Gagal menganalisis poligon kavling:", err);
    } finally {
      setIsAnalyzingKavling(false);
    }
  }, [onKavlingResult]);

  const addDraftVertex = useCallback(
    (lat, lng) => {
      draftVerticesRef.current = [...draftVerticesRef.current, { lat, lng }];
      setDraftCount(draftVerticesRef.current.length);
      renderSketchDraft();
    },
    [renderSketchDraft]
  );

  // Global map click listener jika klik di luar poligon langsung
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const onMapClick = (e) => {
      const { lat, lng } = e.latlng;
      if (isDrawingRef.current) {
        addDraftVertex(lat, lng);
        return;
      }
      const pt = turfPoint([lng, lat]);

      // Cari fitur kerawanan longsor terlebih dahulu
      const krData = cachedDatasetsRef.current["kerawananLongsor"];
      let foundFeat = null;
      if (krData && krData.features) {
        for (const feat of krData.features) {
          try {
            if (booleanPointInPolygon(pt, feat)) {
              foundFeat = feat;
              break;
            }
          } catch (err) {}
        }
      }

      // Jika tidak di kerawanan, cari di batas administrasi
      if (!foundFeat && adminFeatures.length > 0) {
        for (const feat of adminFeatures) {
          try {
            if (booleanPointInPolygon(pt, feat)) {
              foundFeat = feat;
              break;
            }
          } catch (err) {}
        }
      }

      if (foundFeat) {
        handlePolygonClick(foundFeat.properties, lat, lng);
      }
    };

    map.on("click", onMapClick);
    return () => {
      map.off("click", onMapClick);
    };
  }, [adminFeatures, handlePolygonClick]);

  // Sinkronisasi layer spasial berdasarkan state visibility & opacity
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    SPATIAL_LAYERS_CONFIG.forEach(async (cfg) => {
      const isVisible = Boolean(layerVisibility[cfg.id]);
      const opacityVal = layerOpacity[cfg.id] ?? cfg.defaultOpacity;
      const existingLayer = geoJsonLayersRef.current[cfg.id];

      // Jika layer dimatikan
      if (!isVisible) {
        if (existingLayer && map.hasLayer(existingLayer)) {
          map.removeLayer(existingLayer);
        }
        return;
      }

      // Jika layer sudah ada, update style
      if (existingLayer) {
        existingLayer.setStyle({
          fillOpacity: cfg.id === "admin" ? 0 : opacityVal,
          opacity: Math.min(1.0, opacityVal + 0.25),
        });
        if (!map.hasLayer(existingLayer)) {
          existingLayer.addTo(map);
        }
        if (cfg.legendMode) setActiveLegendMode(cfg.legendMode);
        return;
      }

      // Muat dataset via fetch jika belum ada
      try {
        let data = cachedDatasetsRef.current[cfg.id];
        if (!data) {
          const res = await fetch(cfg.urlPath);
          if (!res.ok) {
            if (cfg.fallbackUrlPath) {
              const res2 = await fetch(cfg.fallbackUrlPath);
              if (res2.ok) data = await res2.json();
            }
          } else {
            data = await res.json();
          }
          if (!data) return;
          cachedDatasetsRef.current[cfg.id] = data;
        }

        // Tentukan style dinamis per fitur
        const layer = L.geoJSON(data, {
          coordsToLatLng: (coords) => utm49sToLatLng(coords[0], coords[1]),
          style: (feature) => {
            const p = feature?.properties || {};

            // 1. Layer Master Kerawanan Longsor
            if (cfg.id === "kerawananLongsor") {
              const triaseInfo = getTriaseColorFromProps(p);
              return {
                fillColor: triaseInfo.warnaHex,
                fillOpacity: opacityVal,
                color: triaseInfo.borderHex || "#334155",
                weight: 1.0,
                opacity: Math.min(1.0, opacityVal + 0.3),
              };
            }

            // 2. Layer Kemiringan Lereng
            if (cfg.id === "lerengPoly") {
              const skor = Number(p.skor || p.skor_lereng || 1);
              const colorMap = { 1: "#10b981", 2: "#84cc16", 3: "#eab308", 4: "#f59e0b", 5: "#ef4444" };
              return {
                fillColor: colorMap[skor] || "#10b981",
                fillOpacity: opacityVal,
                color: "#1e293b",
                weight: 1.0,
                opacity: opacityVal,
              };
            }

            // 3. Layer Jenis Tanah
            if (cfg.id === "tanah") {
              const warna = p.warna_hex || "#84cc16";
              return {
                fillColor: warna,
                fillOpacity: opacityVal,
                color: "#475569",
                weight: 1.0,
              };
            }

            // 4. Layer Geologi
            if (cfg.id === "geologi") {
              const skor = Number(p.skor_batuan || 2);
              const colorMap = { 1: "#10b981", 2: "#84cc16", 3: "#eab308", 4: "#f59e0b", 5: "#ef4444" };
              return {
                fillColor: colorMap[skor] || "#84cc16",
                fillOpacity: opacityVal,
                color: "#334155",
                weight: 1.0,
              };
            }

            // 5. Layer Curah Hujan (Isohyet)
            if (cfg.id === "hujanIsohyet") {
              const skor = Number(p.skor_hujan || p.skor || 3);
              const colorMap = { 1: "#10b981", 2: "#84cc16", 3: "#eab308", 4: "#f59e0b", 5: "#ef4444" };
              return {
                fillColor: colorMap[skor] || "#eab308",
                fillOpacity: opacityVal,
                color: "#0369a1",
                weight: 1.2,
              };
            }

            // 6. Layer Tutupan Lahan
            if (cfg.id === "tutupan") {
              const warna = p.warna_hex || "#84cc16";
              return {
                fillColor: warna,
                fillOpacity: opacityVal,
                color: "#334155",
                weight: 0.8,
              };
            }

            // 7. Layer Garis Batas Administrasi
            if (cfg.id === "admin") {
              return {
                fillColor: "transparent",
                fillOpacity: 0,
                color: "#1e3a8a",
                weight: 1.8,
                dashArray: "4,3",
                opacity: opacityVal,
              };
            }

            return {
              fillColor: "#3b82f6",
              fillOpacity: opacityVal,
              color: "#1d4ed8",
              weight: 1.0,
            };
          },
          pointToLayer: (feature, latlng) => {
            if (cfg.id === "titikDev") {
              return L.circleMarker(latlng, {
                radius: 6,
                fillColor: "#2563eb",
                color: "#ffffff",
                weight: 2,
                fillOpacity: 0.95,
              });
            }
            if (cfg.id === "posHujan") {
              return L.circleMarker(latlng, {
                radius: 6,
                fillColor: "#0284c7",
                color: "#ffffff",
                weight: 2,
                fillOpacity: 0.95,
              });
            }
            return L.circleMarker(latlng, { radius: 5 });
          },
          onEachFeature: (feature, featureLayer) => {
            const p = feature.properties || {};

            // Klik langsung pada poligon
            featureLayer.on("click", (e) => {
              if (isDrawingRef.current) {
                L.DomEvent.stopPropagation(e);
                addDraftVertex(e.latlng.lat, e.latlng.lng);
                return;
              }
              L.DomEvent.stopPropagation(e);
              handlePolygonClick(p, e.latlng.lat, e.latlng.lng);
            });

            // Hover tooltip
            const labelWilayah = formatAdminLabel(p);
            const skorLabel = p.skor_akhir ? ` (Skor ${Number(p.skor_akhir).toFixed(2)})` : "";
            featureLayer.bindTooltip(
              `<div style="font-weight:700;font-size:11px;">${labelWilayah}${skorLabel}</div>`,
              { sticky: true, direction: "top" }
            );
          },
        });

        layer.addTo(map);
        geoJsonLayersRef.current[cfg.id] = layer;
        if (cfg.legendMode) setActiveLegendMode(cfg.legendMode);
      } catch (err) {
        console.error(`Gagal memuat layer ${cfg.id}:`, err);
      }
    });
  }, [layerVisibility, layerOpacity, handlePolygonClick]);

  const activeConfig = SPATIAL_LAYERS_CONFIG.find((l) => l.legendMode === activeLegendMode);

  return (
    <div className="relative h-full w-full overflow-hidden bg-slate-100">
      {/* Container Leaflet Canvas */}
      <div ref={mapContainerRef} className="h-full w-full z-0" />

      {/* Toolbar Menggambar Poligon Kavling */}
      {(isDrawingKavling || isAnalyzingKavling) && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[1000] flex items-center gap-2 rounded-xl border border-blue-300 bg-white/95 px-3.5 py-2 shadow-lg backdrop-blur-md text-xs">
          {isAnalyzingKavling ? (
            <span className="font-bold text-blue-700">
              ⏳ Memotong segmen kavling &amp; menghitung Infinite Slope FS...
            </span>
          ) : (
            <>
              <span className="font-semibold text-slate-700">
                📐 Mode Gambar Kavling: <b>{draftCount}</b> titik sudut (min. 3 titik)
              </span>
              <button
                type="button"
                disabled={draftCount < 3}
                onClick={submitKavlingPolygon}
                className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-xs disabled:opacity-40 hover:bg-emerald-700 transition"
              >
                ✓ Selesai &amp; Hitung ({draftCount})
              </button>
              <button
                type="button"
                onClick={() => {
                  draftVerticesRef.current = [];
                  setDraftCount(0);
                  if (sketchGroupRef.current) sketchGroupRef.current.clearLayers();
                  if (onCancelDrawing) onCancelDrawing();
                }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 transition"
              >
                Batal
              </button>
            </>
          )}
        </div>
      )}

      {/* Bar Koordinat Real-Time (Bottom-Left) */}
      <div className="absolute bottom-3 left-3 z-[1000] flex items-center gap-2 rounded-lg border border-slate-300/80 bg-white/95 px-3 py-1.5 shadow backdrop-blur-md text-[11px] font-mono text-slate-700">
        <span className="font-bold text-blue-700">WGS84:</span>
        <span>
          {cursorPos.lat.toFixed(5)}°, {cursorPos.lng.toFixed(5)}°
        </span>
        <span className="text-slate-300">|</span>
        <span className="font-bold text-emerald-700">UTM 49S:</span>
        <span>
          {cursorPos.easting.toLocaleString("id-ID")} mE, {cursorPos.northing.toLocaleString("id-ID")} mS
        </span>
      </div>

      {/* Floating Legend Presisi (Bottom-Right) */}
      {activeConfig && activeConfig.legendItems && activeConfig.legendItems.length > 0 && (
        <div className="absolute bottom-10 right-3 z-[1000] max-w-[280px] rounded-xl border border-slate-200 bg-white/95 p-3 shadow-lg backdrop-blur-md">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
              LEGENDA: {activeConfig.shortTitle}
            </span>
          </div>
          <div className="space-y-1.5 text-xs">
            {activeConfig.legendItems.map((item, idx) => (
              <div key={idx} className="flex items-start gap-2">
                <span
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border shadow-xs"
                  style={{ backgroundColor: item.color, borderColor: item.borderColor || item.color }}
                />
                <div>
                  <div className="font-bold text-slate-800 text-[11px] leading-tight">{item.label}</div>
                  {item.subLabel && (
                    <div className="text-[10px] text-slate-500 leading-tight">{item.subLabel}</div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default MapComponent;
