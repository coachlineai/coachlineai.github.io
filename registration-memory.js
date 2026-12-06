// Keep only the public messaging lookup reference on this browser.
function key(slug, test) {
  return (test ? 'coachline-test-registration:' : 'coachline-join:') + slug;
}
export function rememberRegistration(slug, ref, test = false) {
  for (const name of ['localStorage','sessionStorage']) {
    try { globalThis[name].setItem(key(slug,test),ref); } catch {}
  }
}
export function savedRegistration(slug, test = false) {
  for (const name of ['localStorage','sessionStorage']) {
    try {
      const ref = globalThis[name].getItem(key(slug,test));
      if (ref) {
        rememberRegistration(slug,ref,test);
        return ref;
      }
    } catch {}
  }
  return null;
}
export function forgetRegistration(slug, test = false) {
  for (const name of ['localStorage','sessionStorage']) {
    try { globalThis[name].removeItem(key(slug,test)); } catch {}
  }
}
