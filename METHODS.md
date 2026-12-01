# METHODS — SELARAS 3.3

Sumber kebenaran tunggal untuk persamaan, parameter, asumsi, keterbatasan, dan referensi.
Semua tinggi dalam meter terhadap MSL stasiun pasut Jakarta (UHSLC 161). Waktu t dalam tahun; t0 = 2026.

<!-- id: wl -->
## 1. Muka air rencana

$$WL(t) = Z_{tide} + \Delta SLR_{SSP}(t) + \eta$$

| Simbol | Arti | Default / sumber |
| --- | --- | --- |
| Z_tide | muka air pasut acuan: MHHW atau MHWS (sesuai tipe pasut), atau HAT | `tide.json`, analisis harmonik UTide [codiga2011] dari UHSLC 161 [uhslc] |
| ΔSLR_SSP(t) | kenaikan muka laut relatif, persentil 17/50/83, baseline 1995–2014, **tanpa** background VLM | `slr.json` dari IPCC AR6 regional [ar6] |
| η | tambahan muka air ekstrem non-pasut | parameter pengguna, default 0 m |

- Tipe pasut dari Formzahl F = (K1 + O1)/(M2 + S2). Diurnal/campuran dominan diurnal → MHHW; semidiurnal → MHWS. HAT/LAT dari prediksi 19 tahun.
- ΔSLR antar dekade diinterpolasi linear; di luar 2020–2100 nilai dijepit ke dekade terdekat (tidak diekstrapolasi).
- MSL dihitung untuk 1995–2014 bila rekaman tersedia; jika tidak, selisih terhadap baseline AR6 dicatat (`msl_offset_to_ar6_baseline_m`).
- Kelas Formzahl [pugh1987]: F < 0,25 semidiurnal; 0,25–1,5 campuran dominan semidiurnal; 1,5–3,0 campuran dominan diurnal; > 3,0 diurnal.
- Definisi level (relatif MSL, dari prediksi 19 tahun 2000–2018): HAT/LAT = maks/min prediksi; MHHW/MLLW = rerata tertinggi/terendah harian; MHWS = A(M2) + A(S2) [pugh1987].
- Rekaman UHSLC 161 berakhir 2004, sehingga MSL hanya dari jam valid 1995–2004 (separuh baseline). Offset terhadap baseline AR6 tidak dapat diturunkan dari rekaman ini; `msl_offset_to_ar6_baseline_m` = 0 berarti **tidak diketahui** (asumsi nol), bukan hasil hitungan.
- Analisis harmonik tanpa tren (1984–2004); kenaikan muka laut relatif di stasiun (termasuk penurunan tanah stasiun) tidak dimodelkan, sehingga rerata harmonik tidak terikat epoch dan SA/SSA dapat menyerap sebagian tren.
- Konteks: rob besar Nov 2007 terjadi saat beberapa mekanisme pasang abnormal bertemu [takagi2016]; v1 mengestimasi η dari GEV residu tahunan.

<!-- id: zg -->
## 2. Elevasi darat yang berubah terhadap waktu

$$Z_g(x,t) = Z_g(x,t_d) + v(x)\,g(t)$$

| Simbol | Arti | Default / sumber |
| --- | --- | --- |
| Z_g(x, t_d) | elevasi DTM pada epoch akuisisi t_d, diikat ke MSL Jakarta | `dem.bin` (header `epoch`); bila `epoch` null (DTM tanpa epoch), t_d = parameter pengguna, default t_d = t0 = 2026 (asumsi: DEM mewakili kondisi 2026; penurunan sebelum 2026 tidak dihitung), status Sintetis |
| v(x) | kecepatan vertikal (m/thn, negatif = turun) | `vel.bin`, InSAR 3D 2014–2025 [lapadat2025] |
| g(t) | fungsi waktu menurut skenario | lihat bawah |

Skenario:
- Tren berlanjut: g(t) = t − t_d
- Pengendalian air tanah mulai t_p, waktu paruh τ: untuk t > t_p,
  $$g(t) = (t_p - t_d) + \frac{\tau}{\ln 2}\left(1 - 2^{-(t-t_p)/\tau}\right)$$
  (t_p, τ = parameter pengguna)
- Berhenti di t_s: g(t) = min(t, t_s) − t_d
- Untuk t ≤ t_p, skenario pengendalian sama dengan tren berlanjut. Syarat: t_p ≥ t_d dan t_s ≥ t_d (input di bawah t_d dijepit ke t_d), sehingga g(t_d) = 0 di ketiga skenario.

Grid v(x): IDW (pangkat 2) titik RUM 450 m dalam radius 675 m (1,5 × jarak RUM) = "langsung". Isian tingkat 1: median titik RUM di dalam poligon kelurahan/desa. Isian tingkat 2: IDW radius 1350 m (3 × jarak RUM). Sisanya nodata. σ_v = IDW dari √var_up (isian tingkat 1: median σ titik di zona). Persentase sel langsung/isian/nodata dicatat di header `vel_status`.
Sel dengan v nodata dihitung dengan v = 0 (penurunan tidak diketahui, bukan nol terukur) dan ditandai di UI; luasnya dilaporkan terpisah.

Ketidakpastian: $$\sigma_Z(t)^2 = \sigma_{DTM}^2 + g(t)^2\,\sigma_v^2$$

Konteks: laju penurunan tanah Jakarta umumnya 3–10 cm/thn [abidin2015; abidin2011].

<!-- id: crest -->
## 3. Struktur: tanggul pantai NCICD dan GSW 3.3

$$C_k(t) = C_{k,0} + v_{s,k}\,(t - e_k) + \Delta H_k\,\mathbb{1}[t \ge t_{r,k}],\quad t \ge e_k$$

- Ruas k menghalangi air hanya bila t ≥ e_k (selesai). Sebelumnya, sel ruas tidak menghalangi.
- C_k,0: tinggi puncak saat selesai (parameter). v_s,k: laju penurunan struktur; default = v(x) rata-rata sepanjang ruas. ΔH_k, t_r,k: peninggian opsional.
- Freeboard: F_k(t) = C_k(t) − WL(t). Terlimpasi (air tenang) bila F_k(t) < 0.
- Limpasan gelombang mengikuti EurOtop [eurotop2018] — v1.
- Laguna di belakang GSW: WL_lag dijaga pompa (parameter). v1: neraca air laguna.
- Konteks: tanggul 3 m yang cukup untuk kondisi saat ini dapat kehilangan fungsi sekitar 2040 bila penurunan tanah berlanjut [takagi2017].

<!-- id: flood -->
## 4. Genangan: bathtub terkoneksi

$$\text{wet}(x,t) \iff Z_g(x,t) < WL(t) \;\wedge\; x \leadsto \text{laut melalui sel basah tak terhalang}$$

- Flood fill BFS dari sel `sea.bin` di tepi AOI, merambat melalui sel laut dan sel darat basah; default 4-tetangga, opsi 8-tetangga.
- Sel struktur yang terhalang tidak pernah menjadi benih atau jalur rambat, termasuk bila berada di atas sel laut. Sel laut yang tidak terjangkau (laguna di belakang GSW tertutup) diperlakukan sebagai darat biasa; v0 mengasumsikan muka air laguna dijaga pompa.
- Sel laut (benih) tidak dihitung sebagai genangan. Sel basah diberi kedalaman minimum 1 cm sehingga d > 0 ⇔ basah. Aturan konektivitas dan resolusi DEM sangat memengaruhi luas genangan [poulter2008].
- Sel struktur k terhalang bila t ≥ e_k dan C_k(t) ≥ WL(t).
- Kedalaman: d(x,t) = WL(t) − Z_g(x,t).
- Model bathtub tidak memperhitungkan gesekan dan durasi aliran, sehingga cenderung melebih-lebihkan genangan, terutama di daerah datar [flowtub]. Hasil = "genangan potensial".

<!-- id: exposure -->
## 5. Keterpaparan

- Bangunan tergenang bila d di centroid > 0. Kelas: < 0,3 m; 0,3–1 m; > 1 m.
- Penduduk kelurahan/desa dibagi ke bangunan ∝ luas footprint (dasimetrik). Terpapar = Σ porsi bangunan tergenang. Estimasi.
- Kelurahan/desa yang terpotong batas AOI: penduduk di dalam AOI = pop × (luas kelurahan ∩ AOI / luas kelurahan), asumsi kepadatan seragam per luas; porsi bangunan dinormalisasi atas bangunan di dalam AOI (`aoi_area_frac` di `buildings_kel.json`).
- Sumber footprint: tapak bangunan Dinas Cipta Karya, Tata Ruang dan Pertanahan (CKTRP) DKI Jakarta (status Nyata); bangunan dipakai bila centroid berada di sel darat valid di dalam batas AOI prototipe. AOI untuk `aoi_area_frac` = himpunan sel grid valid (darat ber-DTM dan laut); `aoi_boundary.geojson` adalah versi sederhana (toleransi 20 m, lubang < 1 ha dibuang) hanya untuk tampilan dan validasi titik GSW.
- Tinggi bangunan (LOD1, status Indikatif), urutan prioritas atribut: BHM_mean, lalu OHM_mean, lalu DSM_mean − elevasi tanah (DTM_mean atribut, atau rerata DTM 1,5 m di bawah footprint). Bila sumber prioritas tertinggi yang tersedia bernilai ≤ 0 atau > 300 m (atau < 0,05 m setelah pembulatan ke dm), tinggi dianggap tidak tercatat tanpa beralih ke sumber berikutnya; tanpa nilai default. Tinggi hanya untuk visualisasi, tidak dipakai dalam perhitungan genangan.

<!-- id: validation -->
## 6. Validasi dan sensitivitas

- Peta 2026 (HAT) vs lokasi rob/kebocoran tanggul yang dilaporkan (Marunda Pulo, Kalibaru, Muara Baru). v1: Sentinel-1 + BPBD.
- Sensitivitas: 4 vs 8 tetangga; SSP p17/p50/p83; tiga skenario penurunan tanah.
- Uji unit: cekungan tertutup tidak tergenang; celah 1 sel → belakang tergenang.

<!-- id: limitations -->
## 7. Keterbatasan (wajib tampil di aplikasi)

1. Tidak memodelkan hujan, banjir sungai, drainase, dan pompa (kecuali asumsi laguna).
2. Tidak ada gelombang dan storm surge dinamis; η adalah parameter.
3. Ekstrapolasi InSAR sampai 2100 bergantung kebijakan air tanah; ketidakpastian membesar setelah 2050.
4. Trase GSW indikatif, bukan desain resmi.
5. Hasil hanya sebaik DTM. `dem.bin` memakai hanya DTM 1,5 m DKI (bare-earth, hydro-enforced + jalan; datum ortometrik, geoid belum dikonfirmasi, tanpa ikatan ke MSL Jakarta, epoch tidak tercatat) yang dirata-rata ke 10 m, tanpa pengisian dari DEM lain. Sel darat tanpa DTM (sisi Bekasi/Tarumajaya) berada di luar AOI; batas area yang dihitung digambar sebagai batas AOI prototipe. Status keseluruhan Sintetis; tidak layak untuk keputusan rob.

## Referensi

- [abidin2011] Abidin, H.Z., Andreas, H., Gumilar, I., Fukuda, Y., Pohan, Y.E., Deguchi, T. (2011). Land subsidence of Jakarta (Indonesia) and its relation with urban development. Natural Hazards 59(3):1753–1771. doi:10.1007/s11069-011-9866-9
- [abidin2015] Abidin, H.Z., Andreas, H., Gumilar, I., Brinkman, J.J. (2015). Study on the risk and impacts of land subsidence in Jakarta. Proc. IAHS 372:115–120. doi:10.5194/piahs-372-115-2015
- [ar6] Garner, G.G., Hermans, T., Kopp, R.E., et al. (2021). IPCC AR6 Sea Level Projections, v20210809. doi:10.5281/zenodo.5914710 ; NASA Sea Level Projection Tool https://sealevel.nasa.gov/ipcc-ar6-sea-level-projection-tool
- [codiga2011] Codiga, D.L. (2011). Unified Tidal Analysis and Prediction Using the UTide Matlab Functions. Tech. Rep. 2011-01, Graduate School of Oceanography, Univ. of Rhode Island. Python: `utide`.
- [eurotop2018] EurOtop (2018). Manual on wave overtopping of sea defences and related structures, 2nd ed. https://overtopping-manual.com/
- [flowtub] Kasmalkar, I., Wagenaar, D., Bill-Weilandt, A., Choong, J., Manimaran, S., Lim, T.N., Rabonza, M., Lallemant, D. (2024). Flow-Tub model: a modified bathtub flood model with hydraulic connectivity and path-based attenuation. MethodsX 12:102524. doi:10.1016/j.mex.2023.102524
- [lapadat2025] Lapadat, A.M., Hanssen, R. (2025/2026). 3D displacement velocity estimates associated with groundwater exploitation in Jakarta using satellite radar interferometry (2014–2025). 4TU.ResearchData, v3. doi:10.4121/39e7a39c-d305-425f-b238-1f3a4271dda9 (DataCite; tahun terbit v3 = 2026). Preprint terkait (karya berbeda: Lapadat, Andreas, Brouwer, van Diepen, Pradipta, Hanssen, "Land subsidence in Jakarta in Three Dimensions (2014-2025) ..."): doi:10.31223/X5R45H
- [pugh1987] Pugh, D.T. (1987). Tides, Surges and Mean Sea-Level. John Wiley & Sons, Chichester. (buku, tanpa DOI)
- [poulter2008] Poulter, B., Halpin, P.N. (2008). Raster modelling of coastal flooding from sea-level rise. IJGIS 22(2):167–182. doi:10.1080/13658810701371858
- [takagi2016] Takagi, H. et al. (2016). Projection of coastal floods in 2050 Jakarta. Urban Climate 17:135–145. doi:10.1016/j.uclim.2016.05.003
- [takagi2017] Takagi, H., Fujii, D., Esteban, M., Yi, X. (2017). Effectiveness and limitation of coastal dykes in Jakarta: the need for prioritizing actions against land subsidence. Sustainability 9(4):619. doi:10.3390/su9040619
- [uhslc] UHSLC/JASL Research Quality Data Set, stasiun Jakarta (161). https://uhslc.soest.hawaii.edu/datainfo/ (sitasi resmi dataset: lihat halaman tersebut)
