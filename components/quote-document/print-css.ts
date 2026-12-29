/**
 * For the pages that print the A4 sheet (#printable-content). The browser
 * paginates it itself: A4 with real page margins (the globals.css rule assumes
 * margin-less pages). The shell's viewport-high min-heights would otherwise
 * add a blank trailing page, and in dark mode the dark canvas (color-scheme)
 * would print around the paper.
 */
export const PRINT_CSS =
  "@media print{@page{size:A4;margin:10mm 0 12mm}#printable-content{padding:0 14mm!important}" +
  "body,#main{min-height:0!important}:root{color-scheme:light!important}html,body{background:#fff!important}}";
