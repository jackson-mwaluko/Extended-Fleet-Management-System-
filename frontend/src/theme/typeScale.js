/*
 * One set of text sizes for every page, the same ones the Settings page and the
 * dashboards use (PageTitle: 24 / 13). Write them as plain numbers in sx — the
 * theme multiplies plain numbers by the person's Text size setting — so every
 * page grows and shrinks together. Never write a font size as a string ('20px')
 * on a page: strings are not scaled.
 */
export const TYPE = {
  pageTitle: 24, // the page's h1
  lede: 13, // the line under the page title
  section: 16, // a card or section heading
  cardTitle: 14, // a title inside a card, row or list item
  figure: 26, // a big number in a figure card
  body: 14,
  small: 12,
  tiny: 11,
};
