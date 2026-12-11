# ECHO.

Minimal monochrome quote archive & serendipity PWA.

Live — https://tiensh12369.github.io/ECHO/

SNS, 유튜브, 책 등에서 마주친 문장과 장면을 모아두고, 캘린더에 남기며, 접속할 때마다 랜덤으로 다시 만나는 로컬 퍼스트 웹 앱입니다. 모든 문장과 사진은 브라우저 내부(localStorage / IndexedDB)에만 저장되며, 별도의 서버나 로그인 없이 바로 사용할 수 있습니다.

---

## Preview

| Today (Light · Poster) | Today (Dark · Citation & Highlight) |
| :---: | :---: |
| ![Today Light](./docs/today-light.png) | ![Today Dark](./docs/today-dark.png) |

| Calendar Archive | Planet Map & Keywords |
| :---: | :---: |
| ![Calendar](./docs/calendar.png) | ![Planets](./docs/planets.png) |

---

## Features

- Random Resurfacing — 접속할 때마다 오래 보지 않은 문장에 가중치를 두어 랜덤으로 1개씩 보여줍니다.
- Length-Adaptive Typography — 문장 길이에 따라 One-Line Poster, Short Citation, Long Editorial 3단계 레이아웃으로 자동 전환됩니다. (한·영 시각 길이 보정 포함)
- Minimal Source Indicator — YouTube, Instagram, Threads, X, Book, Web 등을 작은 컬러 도트로 구분하며, 링크를 붙여넣으면 매체와 유튜브 타임스탬프를 자동 인식합니다.
- Calendar & Sliding Photos — 날짜별 출처 도트와 월간 통계를 보여주며, 문장에 첨부한 사진(자동 압축 · IndexedDB)이 캘린더 칸에 흑백 썸네일로 깔리고 2장 이상이면 자동 슬라이딩됩니다.
- Planet Map & Keyword Rank — 별도 AI 모델 다운로드 없이(0MB) 경량 한·영 시맨틱 클러스터링으로 비슷한 의미의 문장끼리 행성으로 묶고, 단어 별자리와 키워드 순위를 함께 제공합니다.
- Poster Export & Dust-Off — 현재 테마와 레이아웃 그대로 1:1 / 9:16 고화질 PNG 포스터를 저장할 수 있으며, 14일 이상 지난 문장은 흐릿하게 나타났다가 터치하면 선명해지는 먼지 털기 연출이 적용됩니다.
- Highlight & Monochrome Toggle — `==강조==` 문법으로 반전 형광펜을 표시하고, 상단 `◐` 버튼으로 라이트/다크 모드를 전환할 수 있습니다.

---

## Run Locally

```bash
python -m http.server 8080
```

실행 후 `http://localhost:8080`에 접속합니다. 스마트폰에서는 배포 주소에 접속한 뒤 홈 화면에 추가하면 PWA 앱처럼 사용할 수 있습니다.

---

## Shortcuts

| Key | Action |
| :--- | :--- |
| `Space` | 오늘 화면에서 다른 문장 랜덤 뽑기 |
| `N` | 새 문장 기록 모달 열기 |
| `Ctrl + Enter` / `⌘ + Enter` | 모달에서 즉시 저장 |
| `Ctrl + V` | 모달이 열려 있을 때 클립보드 이미지 바로 첨부 |
| `Esc` | 모달 또는 라이트박스 닫기 |

---

## Structure

```text
ECHO/
├── index.html            # 앱 구조 및 뷰 (오늘 / 캘린더 / 단어 / 목록)
├── styles.css            # 모던 흑백 라이트·다크 테마 및 반응형 스타일
├── app.js                # 로컬 저장, IndexedDB 이미지 압축, 행성 클러스터링, PNG 포스터
├── manifest.webmanifest  # PWA 메타데이터
├── sw.js                 # Network-First 서비스 워커
├── icon.svg              # 앱 아이콘
└── docs/                 # README 프리뷰 스크린샷
```
