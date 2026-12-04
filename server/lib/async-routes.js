import { Router } from "express";

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const isAsync = (fn) => typeof fn === "function" && fn.constructor?.name === "AsyncFunction";

for (const method of ["get", "post", "put", "delete", "patch", "all", "options", "head"]) {
  const original = Router.prototype[method];
  Router.prototype[method] = function patched(...args) {
    return original.apply(
      this,
      args.map((a) => (isAsync(a) ? wrap(a) : a))
    );
  };
}
