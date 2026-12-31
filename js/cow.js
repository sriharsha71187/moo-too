// One cow, drawn once. Coats are only colours, set in styles.css as .coat-1 to .coat-8 and .coat-pink.
export const COATS = ['Friesian', 'Hereford', 'Jersey', 'Angus', 'Highland', 'Charolais', 'Blue roan', 'Red poll'];

export function cow(coat, extra = '') {
  const highland = coat === 5 ? '<path class="fringe" d="M31 27c3-9 11-13 19-13s16 4 19 13c1 9-1 17-4 21-2-4-3-7-4-9-1 5-3 9-6 12-1-5-2-8-3-10-1 5-4 9-7 11-1-5-2-8-3-11-2 4-4 7-7 9-3-6-5-14-4-23z"/>' : '';
  return `<svg class="cow coat-${coat} ${extra}" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
<path class="horn" d="M33 24c-7-1-12-6-12-14 5 5 10 6 17 7zM67 24c7-1 12-6 12-14-5 5-10 6-17 7z"/>
<path class="ear" d="M30 32C21 23 9 25 3 33c5 10 17 14 27 9zM70 32c9-9 21-7 27 1-5 10-17 14-27 9z"/>
<path class="ear-in" d="M27 35c-6-4-12-4-17-1 4 5 10 7 17 5zM73 35c6-4 12-4 17-1-4 5-10 7-17 5z"/>
<path class="hide" d="M50 14c14 0 23 8 23 21 0 11-3 18-4 27-1 14-8 25-19 25S32 76 31 62c-1-9-4-16-4-27 0-13 9-21 23-21z"/>
<path class="patch" d="M51 14c13 0 22 8 22 21 0 9-2 15-3 22-9 1-16-4-18-13-2-10 2-19-1-30z"/>
<path class="blaze" d="M45 15h10c-2 14-2 26 3 42H42c5-16 5-28 3-42z"/>${highland}
<ellipse class="muzzle" cx="50" cy="73" rx="24" ry="17"/>
<path class="line" d="M41 81c5 4 13 4 18 0"/>
<ellipse class="nostril" cx="41" cy="70" rx="3.4" ry="4.4"/><ellipse class="nostril" cx="59" cy="70" rx="3.4" ry="4.4"/>
<circle class="eye" cx="38" cy="45" r="4.6"/><circle class="eye" cx="62" cy="45" r="4.6"/>
<circle class="glint" cx="39.6" cy="43.4" r="1.5"/><circle class="glint" cx="63.6" cy="43.4" r="1.5"/></svg>`;
}
