// The portal has no loading screens: no splash when it opens, none between pages, none while the session is checked.
//
// Right after a successful sign-in, the sign-in page sets `afterSignIn.instantPage`, and the first page after it
// appears at once and complete (components/Layout.tsx: no fade, blur or slide-in, sidebar logo already whole).
export const afterSignIn = { instantPage: false };
