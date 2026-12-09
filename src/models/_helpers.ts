import { Schema, type Model } from "mongoose";
import { activeDbConnection } from "../lib/db/model-connection";
import { currentRequestScope } from "../lib/db/request-scope.mjs";

/** Resolve models lazily against the active connection, not the global default.
 * A function proxy preserves existing Model methods, constructors and call sites.
 */
export function defineModel<T>(name: string, schema: Schema<T>): Model<T> {
  const resolve = (): Model<T> => {
    const db = activeDbConnection();
    return (db.models[name] as Model<T> | undefined) ?? db.model<T>(name, currentRequestScope() ? schema.clone() : schema);
  };
  const target = function () { throw new Error("Model proxy target must not execute"); };
  return new Proxy(target, {
    get(_target, property) {
      // Preserve non-configurable, non-writable function properties.
      const descriptor = Reflect.getOwnPropertyDescriptor(target, property);
      if (descriptor && !descriptor.configurable && "value" in descriptor && !descriptor.writable) return descriptor.value;
      if (property === "modelName") return name;
      if (property === "schema") return schema;
      // Promise/React inspection must not compile a model or open a connection.
      if (property === "then") return undefined;
      const model = resolve();
      const value: unknown = Reflect.get(model, property, model);
      return typeof value === "function" && property !== "prototype" ? value.bind(model) : value;
    },
    has(_target, property) {
      return property === "modelName" || property === "schema" || Reflect.has(resolve(), property);
    },
    construct(_target, args) { return Reflect.construct(resolve(), args); },
    apply(_target, _receiver, args) { return Reflect.apply(resolve(), undefined, args); },
  }) as unknown as Model<T>;
}

export const PUBLISH_STATUSES = ["draft", "review", "published", "archived"] as const;
export type PublishStatus = (typeof PUBLISH_STATUSES)[number];

export const publishFields = {
  status: { type: String, enum: PUBLISH_STATUSES, default: "draft", index: true },
  publishedAt: { type: Date },
  scheduledFor: { type: Date },
  updatedBy: { type: String },
};

export const seoFields = {
  metaTitle: { type: String, maxlength: 70 },
  metaDescription: { type: String, maxlength: 170 },
  ogImage: { type: String },
  noindex: { type: Boolean, default: false },
};
