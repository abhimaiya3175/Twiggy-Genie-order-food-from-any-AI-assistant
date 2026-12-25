export function Feast() {
  return (
    <svg className="feast" viewBox="-42 -28 524 380" aria-hidden>
      <defs>
        <pattern
          id="grain"
          width="18"
          height="18"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M1 5l6 2M12 1l-2 6M6 12l5 3M15 12l2-2"
            stroke="#e4b563"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </pattern>
        <g id="herb">
          <path
            fill="#72b449"
            d="M0 3Q-32-8-17-13Q-21-24-7-16Q-14-34 0-28Q12-31 6-14Q22-25 19-12Q30-5 0 3"
          />
          <path
            stroke="#174b36"
            strokeWidth="1.8"
            d="M1 8L0-18M0-7l12-5M-1-2l-11-9"
          />
        </g>
        <g id="lime">
          <circle r="31" fill="#70a133" />
          <circle r="27" fill="#faf3b0" />
          {Array.from({ length: 8 }, (_, i) => (
            <path
              key={i}
              fill="#c1d555"
              d="M0-3L-8-22Q0-25 8-22Z"
              transform={"rotate(" + i * 45 + ")"}
            />
          ))}
        </g>
        <g id="chilli">
          <path
            fill="#e24726"
            d="M0 0Q4-14 17-13C28-12 43 6 78-7C61 10 32 16 11 10Z"
          />
          <path
            fill="none"
            stroke="#ff9172"
            strokeWidth="3"
            d="M12-7Q19-9 30-3"
          />
          <path
            fill="#70ad50"
            d="M6-11L14-13L7-5L14 1L6 0L6 8L-4 0Q-8-9-20-8Q-17-15 6-5"
          />
        </g>
        <g id="star">
          <path
            d="M0-16Q1-1 14 0Q1 1 0 16Q-1 1-14 0Q-1-1 0-16"
            fill="#ffe2a1"
          />
        </g>
        <g id="leaf">
          <path d="M0 0 Q-48 -30 -10 -72 Q24 -35 0 0" fill="#56a663" />
          <path d="M0 0L-10 -60" stroke="#174b36" strokeWidth="3" />
        </g>
        <g id="piece">
          <rect x="-21" y="-18" width="42" height="36" rx="9" fill="#a13114" />
          <rect x="-19" y="-22" width="40" height="33" rx="7" fill="#ffb433" />
          <path fill="#fff1b8" d="M-19-13Q-19-22-12-22H14L5-12L15 2H-16Z" />
          <path fill="#dd6623" d="M-16 2L-4-5L-1 3L-10 6ZM12-19H18V-6L10-11Z" />
          <path
            d="M-12 -18h24"
            stroke="#ffe6a9"
            strokeWidth="4"
            strokeLinecap="round"
          />
        </g>
      </defs>
      <path
        d="M-20 194C-38 120 27 97 47 119S25 160 5 117C-12 65 72 34 101 55M356 236Q472 221 436 115"
        stroke="#b2c790"
        strokeDasharray="5 9"
        fill="none"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <g transform="translate(357 263) rotate(24)">
        <use href="#leaf" transform="scale(1.6)" />
        <use href="#leaf" transform="rotate(58) scale(1.3)" />
        <use href="#leaf" transform="rotate(102)" />
      </g>
      <g transform="translate(301 58) rotate(-18)">
        <use href="#leaf" transform="rotate(28)" />
        <use href="#leaf" transform="rotate(78)" />
      </g>
      <g transform="translate(212 161) rotate(-16)">
        <g transform="translate(-91 -60) rotate(-37)">
          <use href="#leaf" />
          <use href="#leaf" transform="rotate(-52)" />
          <use href="#leaf" transform="rotate(47)" />
        </g>
        <circle cy="12" r="141" fill="#2d281b" opacity=".24" />
        <circle r="141" fill="#fff8da" />
        <circle
          r="130"
          fill="none"
          stroke="#d4ad59"
          strokeDasharray="3 8"
          strokeWidth="5"
        />
        <circle r="117" fill="#ffe8b4" />
        <circle r="114" fill="url(#grain)" />
        <path
          d="M-94 70A117 117 0 0 1 79 -86Q110 -28 54 9T-94 70"
          fill="#ed5722"
        />
        {[
          [-77, -21, 35],
          [-37, -68, 38],
          [9, -30, 60],
          [29, -76, -10],
          [-45, 8, -11],
          [53, -27, 20],
          [-83, 23, -28],
        ].map(([x, y, r]) => (
          <use
            key={x}
            href="#piece"
            transform={`translate(${x} ${y}) rotate(${r})`}
          />
        ))}
        <path
          d="M-100 6Q-34 -27 -40 -58T8 -66T61 -65"
          fill="none"
          stroke="#ffedb5"
          strokeWidth="5"
          strokeLinecap="round"
        />
        {[
          [-50, -32],
          [40, -60],
          [-15, 0],
          [18, 60],
          [-57, 62],
        ].map(([x, y]) => (
          <g key={x} transform={`translate(${x} ${y}) scale(.32)`}>
            <use href="#leaf" />
            <use href="#leaf" transform="rotate(70)" />
            <use href="#leaf" transform="rotate(-60)" />
          </g>
        ))}
        <use href="#lime" transform="translate(-59 65) scale(.85)" />
        <use href="#herb" transform="translate(0 74) rotate(70) scale(.64)" />
        <g transform="translate(81 54)">
          <circle cy="5" r="49" fill="#5d331b" opacity=".2" />
          <circle r="48" fill="#fff" />
          <circle r="40" fill="#45804c" />
          <path
            d="M-27 0q26 34 47 8t-20 -24t-3 20"
            stroke="#abc851"
            strokeWidth="5"
            fill="none"
          />
        </g>
      </g>
      <g transform="translate(64 255) rotate(-28)">
        <circle cy="6" r="57" fill="#112d22" />
        <circle r="56" fill="#fff4cb" />
        <circle r="48" fill="#db9f51" />
        <circle r="45" fill="#fff7ea" />
        {[
          [4, 28],
          [-21, 13],
          [21, -9],
          [-18, -16],
          [5, -25],
          [26, 17],
        ].map(([x, y]) => (
          <g
            transform={"translate(" + x + " " + y + ") rotate(" + x * 6 + ")"}
            key={x}
          >
            <rect x="-9" y="-8" width="16" height="13" rx="2" fill="#9dc874" />
            <rect x="-8" y="-6" width="12" height="10" rx="2" fill="#d4e8a1" />
            <rect x="7" y="6" width="9" height="9" fill="#f97e58" />
          </g>
        ))}
        <use href="#herb" transform="translate(0 7) rotate(-33) scale(.66)" />
      </g>
      <use href="#chilli" transform="translate(37 38) rotate(35)" />
      <use
        href="#chilli"
        transform="translate(362 288) rotate(147) scale(.85)"
      />
      <use href="#lime" transform="translate(396 152) rotate(-14) scale(1.1)" />
      <use href="#herb" transform="translate(16 186) rotate(-46) scale(.8)" />
      <use href="#herb" transform="translate(428 56) rotate(52)" />
      <use href="#herb" transform="translate(136 323) rotate(74) scale(.78)" />
      <use href="#star" x="145" y="13" />
      <use href="#star" x="398" y="302" />
      <use href="#star" x="13" y="75" />
      <g fill="#ffd76f" transform="translate(-11 -8)">
        <path d="M365 1q0 41 37 41q-37 0 -37 41q0 -41 -37 -41q37 0 37 -41M63 199q0 30 29 30q-29 0 -29 30q0 -30 -29 -30q29 0 29 -30" />
      </g>
    </svg>
  );
}
