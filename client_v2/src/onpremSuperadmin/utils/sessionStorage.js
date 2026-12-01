const key = 'videora-onprem-superadmin-token';
export default {
  get: () => sessionStorage.getItem(key),
  set: (_name, value) => sessionStorage.setItem(key, value),
  remove: () => sessionStorage.removeItem(key),
};
