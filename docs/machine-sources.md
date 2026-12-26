# 웨이트 머신 카탈로그 출처 및 검수 기준

- **최종 확인일**: 2026-12-27
- **수집 원칙**: 제조사 공식 사이트, 공식 PDF 카탈로그, 공식 총판(호주·미국) 및 상업용 정비 명세표에서 직접 확인한 **상업용 스트렝스 머신**(`pin`, `plate`, `smith`, `cable`)만 수록했다.
- **가정용/비머신 제외 원칙**: 유산소, 스탠드얼론 벤치(플랫·인클라인·디클라인·프리처·유틸리티·복근), 케이블/스미스 없는 파워·하프·스쿼트 랙/리그, 덤벨/원판 거치대, 가정용 홈짐(`G2/G4/G7 Home Gym`, `Fit 3 Multi Gym`) 제외.

---

## 1. 브랜드별 공식 카탈로그 대조 현황 (총 12개 브랜드 · 1,237대 · 78개 시리즈)

| 브랜드 | 공식 원전 전체 개수 | 앱 수록 개수 (단종 포함) | 시리즈 수 | 차이와 이유 | 주요 출처 |
| --- | ---: | ---: | ---: | --- | --- |
| 해머 스트렝스 | 115 | 91 (12) | 5 | 사이트맵 `hammer-strength`/`plate-loaded`/`selectorized`/`benches` 115개 중 `accessories/*` 7개(범퍼·바벨·덤벨·케틀벨·볼), 프리웨이트 벤치/랙/스토리지 16개, `Assisted Nordic Ham` 1개, 중복 단축 URL, LF 브랜드(`life-fitness-*`) 13개(라이프 피트니스로 분리) 제외 (`iso-lateral-decline-chest-press`·`iso-lateral-leg-extension`·`iso-lateral-t-bar-row`·`mts-iso-lateral-shoulder-press`·`mts-iso-lateral-triceps-extension`·`smith-machine(HSSM)` 반영) | `https://www.lifefitness.com/en-us/sitemap.xml` |
| 라이프 피트니스 | 193 | 95 (1) | 7 | 사이트맵 193개(+LF Signature PL 12개 포함) 중 `racks/benches/storage` 90여개, 카테고리 인덱스 4개, 가정용 4종(`G2/G4/G7 Home Gym`, `Fit 3 Multi Gym`), 중복 슬러그 2개 제외 | `https://www.lifefitness.com/en-us/sitemap.xml` |
| 테크노짐 | 135 | 129 (22) | 7 | 정비 명세표 135개 중 Pure `Glute-Ham` / `Adjustable Decline Abdominal` / `Lower Back` 벤치 및 구형 `P8/P9`·올림피아 벤치 6종 제외.<br>**참고**: 공식 본사(`technogym.com`)는 봇 차단(403), 한국 공식몰(`technogymkr.com`)은 `리폼·유니카·키네시스 퍼스널·덤벨/벤치` 등 가정·부티크 품목만 판매하므로 상업용 셀렉션/퓨어 라인업은 정비 명세표(`maestrowellness.com`)를 출처로 사용했다. | `https://maestrowellness.com/reparation-musculation-technogym-selection-700-900-paris/` 외 3개 정비표<br>`https://www.technogymkr.com/product/list.html?cate_no=88` |
| 싸이벡스 | 149 | 103 (37) | 7 | 사이트맵 `cybex-products` 127개 중 유산소(Arc Trainer·R/V 시리즈·IC5·SPARC), 콘솔(50L/70T), 벤치·랙·덤벨·스토리지 46개 제외 + LF Support Hub 공식 매뉴얼 검증 `VR3(12000~12220)` 22종 추가 | `https://www.lifefitness.com/en-us/sitemap.xml`<br>Life Fitness Support Hub Cybex VR3 Manual |
| 매트릭스 | 265 | 135 (0) | 8 | 한국 사이트맵 265개(URL `#specifications` 앵커 제거 후 기준) 중 유산소·인덱스, Ultra `G7-S*B` 파생 중복 21개, 프리웨이트 벤치·랙 62개, `Racks & Platforms` 10개, Connexus 리그 11개(코넥서스 펑셔널 트레이너는 포함) 제외 | `https://kr.matrixfitness.com/sitemap.xml` |
| 파나타 | 177 | 111 (0) | 7 | 호주 공식 디스트리뷰터 REST 177개 중 가구/소파/리셉션/인테리어 11개, `1PWL` 파워리프팅 랙/플랫폼 6개, `1HP2xx` 올림피아 벤치·랙 16개, `1FW509` 컬랙·`1FE233` 밀리터리벤치·`1DFC5/7` 랙 등 총 66개 제외. 접두사별 공식 시리즈(`1FE=FitEvo 핀`, `1FW=FreeWeight Special`, `1HP=FreeWeight HP`, `1MTH=Monolith`, `1SC/1SCD=SEC`) 교차 검증 반영 | `https://www.panattagymequipment.com.au/wp-json/wp/v2/product`<br>`https://panattakorea.com/` |
| 짐80 | 246 | 153 (0) | 8 | 공식 2026 PDF 246개 모델 중 `Benches` 라인 13개, `Iron Qube` 리그 7개, `Basics`/`80Athletics` 랙·스탠드·거치대·행거 73개 제외 | `https://gym80.de/wp-content/uploads/2026/11/gym80-web.pdf` (69p) |
| 노틸러스 | 93 | 84 (0) | 5 | Ardent 공식 PDP·제품 페이지 93개 SKU 중 `Instinct` 벤치(`9NN-B*`) 7개·덤벨 랙(`9NN-R*`) 2개 제외. (구형 `Nitro Plus` 20종은 개별 제품 URL·모델 확인 불가로 제외) | `https://ardentfitness.com/nautilus/` 및 각 시리즈 PDP |
| 프리코 | 101 | 78 (0) | 5 | 공식 디지털 카탈로그(76p) + 공식 웹(`Resolute`, `Vitality`, `Discovery`, `Glutebuilder`, `Functional`) 확인 전체 101개 중 `DBR*`·`VBR*` 벤치/랙/거치대 23개 제외(웹 전용 `RSL0502/0626/0653`, `VSL002BP~VSL028BP`, `DPL0308/0543/0560/0561/0562` 및 PDF Functional `302/304/320` 반영) | `https://static.precor.com/PDF/Precor-Digital-Catalog-EN.pdf`<br>`https://www.precor.com/en-US/strength/` |
| 아스널 스트렝스 | 165 | 58 (0) | 4 | 본 사이트(`myarsenalstrength.com/sitemap.xml`) 165개 URL 중 비제품 안내페이지, `Alpha/Bravo` 벤치·랙·선반·슬레드·스쿼트박스·GHD·VKR 등 107개 제외 (`demo`에만 있던 `Reloaded Iso Conv Shoulder Press` 제외) | `https://www.myarsenalstrength.com/sitemap.xml`<br>`https://demo.myarsenalstrength.com/new-products` |
| 뉴텍 | 137 | 106 (1) | 9 | 공식 쇼핑몰 9개 스트렝스 카테고리(`50..63`) 137개 중 `3D RACK`·파워랙·하프랙·스쿼트랙·올림피아/조절식 벤치·덤벨/바벨 거치대 31개 제외 | `https://ntws.co.kr/` (`50,51,52,53,54,58,59,60,63`) |
| 드랙스 | 131 | 94 (0) | 7 | 7개 스트렝스 페이지 131개 중 `Pure Plate` 벤치 3종, `Rack & Bench` 비가동 랙·벤치, `Welliv Pro Dual` 내 `Welliv Pro` 중복 항목 등 37개 제외 | `https://www.draxfit.com/strength/*/products` |

---

## 2. 기존 `machines.ts` 대비 빠진 전체 기구 목록과 이유

기존 `src/domain/machines.ts`(`5c0da4f` 이전 `79af9db`)에는 실존 조사 대신 `SELECTORIZED(12)`·`PLATE_LOADED(9)` 공통 추측 목록이 복붙되어 있었으며, 브랜드별로 아래 항목을 제외하거나 공식 명칭·시리즈 모델로 교체했다.

- **해머 스트렝스**: `리니어 핵 프레스` → 공식 카탈로그 명칭은 `핵 스쿼트`(`Hack Squat`)와 `리니어 레그 프레스`(`Linear Leg Press`)로 분리되어 있어 해당 이름으로 교체. `아이소 래터럴 체스트 프레스`·`인클라인 프레스`·`디클라인 프레스` → `아이소 래터럴 벤치 프레스`·`인클라인 프레스`·`디클라인 체스트 프레스`로 정식 영문명에 맞게 정리(기존 이름은 `aliases`로 호환).
- **라이프 피트니스**: 추측 기반 `SELECTORIZED` 공통 배열에서 브랜드에 실제로 없는 범용 명칭 제거 후 `Insignia`/`Axiom`/`Circuit`/`Signature` 실모델로 교체. `Fit 3 Multi Gym`, `G2/G4/G7 Home Gym`은 가정용이므로 이번 수정에서 제외.
- **테크노짐**: `SELECTORIZED` 공통 12종(실존하지 않던 단일 명칭 `펙덱 플라이`→`펙덱 플라이(펙토랄)`, `랫 풀다운`→`버티컬 트랙션`/`랫 머신`·`풀다운` 등) 교체.
- **싸이벡스**: 기존 `이글 시리즈` 단일 가정(`SELECTORIZED`+힙 2종)을 `Prestige VRS`/`Ion`/`Plate Loaded`/`Total Access`/`Bravo`/`Eagle NX(단종)`/`VR3(단종)`로 대체. `Arc Trainer`·`SPARC` 유산소는 제외.
- **매트릭스**: 기존 `펙 플라이 / 리어 델트`·`트라이셉스 프레스` 등 12종 수동 목록을 사이트맵 기준 135종으로 교체. `MG-PL50 Ab Crunch Bench` 등 벤치 제외.
- **파나타**: 기존 `PLATE_LOADED` 공통 9종(`인클라인 프레스`, `펜듈럼 스쿼트`, `체스트 프레스` 등) + 추정 `슈퍼 랫 머신`, `컨버징 체스트 프레스`를 실제 `1FW`/`1HP`/`1MTH`/`1FE`/`1SCD`/`1SC`/`1DFC` 모델로 교체.
- **짐80**: 기존 `PLATE_LOADED` 9종 공통 복붙(`체스트 프레스`, `인클라인 프레스`, `숄더 프레스`, `하이 로우`, `펜듈럼 스쿼트` 등 — Gym80 Pure Kraft에는 `Pendulum Squat` 미수록)을 공식 PDF 기준 153종으로 교체.
- **노틸러스**: 기존 `SELECTORIZED` 12종 공통 복붙(특수 명칭 불일치 `리어 델트`, `시티드 로우`→`버티컬 로우`/`로우 로우`, `펙덱 플라이`→`펙 플라이/리어 델트` 등) 교체 및 원전 URL 미확인 구형 `Nitro Plus` 20종 제외.
- **프리코**: 기존 `SELECTORIZED` 12종 공통 복붙(기존 `시티드 로우`, `체스트 프레스` 등 단일 가정) 및 잘못 넣었던 미실존 번호(`307B`, `RSL0102`) 제거 후 PDF·공식 웹 78종 반영.
- **아스널 스트렝스**: 기존 `PLATE_LOADED` 9종 공통 복붙 및 본 사이트 미존재 `Reloaded Iso Conv Shoulder Press` 제외.
- **뉴텍**: 기존 `SELECTORIZED` 12종 + `PLATE_LOADED` 3종 추측 조합(`리어 델트` 단독 등) 교체, `ADVANCE 3D RACK` 제외.
- **드랙스**: 기존 `SELECTORIZED` 12종 + `PLATE_LOADED` 3종 추측 조합 교체.
