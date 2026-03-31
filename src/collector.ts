import {
  Components,
  Content,
  ContentType,
  HttpMethod,
  Parameter,
  PathItem,
  PathMethod,
  PathOption,
  Paths,
  RequestBody,
  Response,
  Schema,
  Schemas,
  Swagger,
} from "./types";

type Options = {
  includes?: PathOption[];
  excludes?: PathOption[];
  typeMapper?: Record<string, string>;
  unwrapActionResult?: boolean;
  overrideOperations?: string[];
  excludeContentBodyTypes?: string[];
};

export class Collector {
  private readonly targetSwagger: Swagger;

  private constructor(
    private readonly swagger: Swagger,
    private readonly includes: PathOption[] = [],
    private readonly excludes: PathOption[] = [],
    private readonly typeMapper: Record<string, string> = {},
    private readonly unwrapActionResult: boolean = false,
    private readonly overrideOperations: string[] = [],
    private readonly excludeContentBodyTypes: string[] = [],
  ) {
    this.targetSwagger = this.createBaseSwaggerStructure(swagger);
  }

  public static async create(
    swagger: Swagger,
    {
      excludes,
      includes,
      typeMapper,
      unwrapActionResult,
      overrideOperations,
      excludeContentBodyTypes,
    }: Options = {},
  ) {
    return new Collector(
      swagger,
      includes,
      excludes,
      typeMapper,
      unwrapActionResult,
      overrideOperations,
      excludeContentBodyTypes,
    );
  }

  public execute(): Swagger {
    const paths = this.filterPathsByAllowedRoutes(this.swagger.paths);

    for (const [path, pathItem] of Object.entries(paths)) {
      const normalized = this.normalizedValuesFromPathItem(
        JSON.parse(JSON.stringify(pathItem)),
      );

      if (this.unwrapActionResult) {
        this.unwrapActionResultInPathItem(
          normalized,
          this.swagger?.components?.schemas ?? {},
        );
      }

      if (this.overrideOperations.length > 0) {
        this.resetOperationIds(normalized);
      }

      this.targetSwagger.paths[path] = normalized;
      this.collectSchemasFromPathItem(normalized);
    }

    if (this.excludeContentBodyTypes.length) {
      this.onlyRequestContentBodyType();
    }

    this.resolveAllSchemaReferences();
    this.resolveAllSchemasRequiredProperties();

    return this.targetSwagger;
  }

  private createBaseSwaggerStructure(swagger: Swagger): Swagger {
    return {
      openapi: swagger.openapi,
      info: swagger.info,
      paths: {} as Paths,
      components: {
        schemas: {} as Schemas,
        securitySchemes: swagger.components?.securitySchemes || {},
      } as Components,
      security: swagger.security || [],
    };
  }

  private filterPathsByAllowedRoutes(paths: Paths): Paths {
    const filteredPaths: Paths = {};

    for (const [path, pathItem] of Object.entries(paths)) {
      const methods = Object.keys(pathItem).map((m) =>
        m.toUpperCase(),
      ) as PathMethod["method"][];

      if (this.isPathAllowed(path, methods, this.includes)) {
        filteredPaths[path] = pathItem;
        continue;
      }

      if (this.isPathAllowed(path, methods, this.excludes)) {
        continue;
      }
    }

    return filteredPaths;
  }

  private isPathAllowed(
    path: string,
    methods: PathMethod["method"][],
    options: PathOption[],
  ): boolean {
    return options.some((opt) => {
      if (typeof opt === "string") {
        return opt === path;
      }

      if ("path" in opt && "method" in opt) {
        return opt.path === path && methods.includes(opt.method);
      }

      return false;
    });
  }

  private normalizedValuesFromPathItem(pathItem: PathItem) {
    if (!pathItem) return pathItem;

    const override = { ...pathItem };

    Object.entries(pathItem).forEach(([method, content]) => {
      if (content?.parameters) {
        override[method]!.parameters = content.parameters.map(
          ({ schema, required, ...parameter }) => ({
            ...parameter,
            required: required ?? false,
            schema: this.normalizeSchemaValues(schema!),
          }),
        );
      }

      if (content?.requestBody?.content) {
        override[method]!.requestBody!.content =
          this.getNormalizeSchemaValueFromContent(content.requestBody.content);
      }

      if (content?.responses) {
        override[method]!.responses = Object.fromEntries(
          Object.entries(content?.responses).map(([code, response]) => {
            const _response = { ...response };
            _response.content = this.getNormalizeSchemaValueFromContent(
              response.content!,
            );

            return [code, _response];
          }),
        );
      }
    });

    return override;
  }

  private normalizeSchemaValues(schema: Schema) {
    if (!schema) return schema;

    const override = { ...schema };

    if (this.typeMapper[override?.type as string]) {
      override.type = this.typeMapper[override.type as string];

      if (override.type === "number") {
        override.format = "float";
      }
    }

    for (const key of ["oneOf", "anyOf", "allOf"] as const) {
      const list = (override as any)[key];
      if (Array.isArray(list)) {
        (override as any)[key] = list.map((s: Schema) =>
          this.normalizeSchemaValues(s),
        );
      }
    }

    if (override.type === "object" && override.properties) {
      Object.entries(override.properties).forEach(([key, _schema]) => {
        override.properties![key as keyof typeof override.properties] =
          this.normalizeSchemaValues(_schema);
      });
      return override;
    }

    if (override.type === "array" && override.items) {
      override.items = this.normalizeSchemaValues(override.items);
      return override;
    }

    return override;
  }

  private getNormalizeSchemaValueFromContent(content: Content) {
    if (!content) return content;

    return Object.fromEntries(
      Object.entries(content).map(([mediaType, contentMedia]) => [
        mediaType,
        {
          schema: this.normalizeSchemaValues(contentMedia?.schema!),
        },
      ]),
    );
  }

  private unwrapActionResultInPathItem(
    pathItem: PathItem,
    sourceSchemas: Schemas,
  ): void {
    const methods = [
      "get",
      "post",
      "put",
      "patch",
      "delete",
      "options",
      "head",
      "trace",
    ] as const;

    for (const m of methods) {
      const op = (pathItem as any)[m] as HttpMethod | undefined;
      if (!op?.responses) continue;

      for (const [, resp] of Object.entries(op.responses)) {
        const content = (resp as Response)?.content;
        if (!content) continue;

        for (const [, media] of Object.entries(content)) {
          if (!media?.schema) continue;
          media.schema = this.unwrapActionResultSchema(
            media.schema as Schema,
            sourceSchemas,
          );
        }
      }
    }
  }

  private unwrapActionResultSchema(
    schema: Schema,
    sourceSchemas: Schemas,
  ): Schema {
    if (!schema) return schema;

    for (const key of ["oneOf", "anyOf", "allOf"] as const) {
      const list = (schema as any)[key];
      if (Array.isArray(list)) {
        (schema as any)[key] = list.map((s: Schema) =>
          this.unwrapActionResultSchema(s, sourceSchemas),
        );
      }
    }

    if (schema.$ref && typeof schema.$ref === "string") {
      const unwrapped = this.tryUnwrapRef(schema.$ref, sourceSchemas);
      if (unwrapped) return { $ref: unwrapped };
      return schema;
    }

    if (schema.type === "array" && schema.items) {
      schema.items = this.unwrapActionResultSchema(
        schema.items as Schema,
        sourceSchemas,
      );
      return schema;
    }

    return schema;
  }

  private tryUnwrapRef(ref: string, sourceSchemas: Schemas): string | null {
    const name = ref.split("/").pop();
    if (!name) return null;
    const target = sourceSchemas[name];
    const valueRef = target?.properties?.value?.$ref as string | undefined;
    if (valueRef) return valueRef;

    return null;
  }

  private resetOperationIds(pathItem: PathItem) {
    Object.entries(pathItem).forEach(([method, content]) => {
      if (!content || !content.operationId) return;
      const opId = content.operationId;
      const operations = this.overrideOperations;

      if (!operations.some((op) => opId === op || opId.startsWith(`${op}_`)))
        return;

      const tags = content.tags?.[0]?.split("-");
      const [name] = opId.includes("_") ? opId.split("_") : [opId];

      tags?.pop();

      const operationId = [name]
        .concat(tags ?? [])
        .map(this.toFirstUpperCase)
        .join("");

      pathItem[method] = {
        ...content,
        operationId,
      };
    });
  }

  private toFirstUpperCase(part: string, index: number) {
    if (index === 0) return part;
    return part.charAt(0).toUpperCase() + part.slice(1);
  }

  private collectSchemasFromPathItem(pathItem: PathItem) {
    for (const httpMethod of Object.values(pathItem)) {
      if (!httpMethod || typeof httpMethod !== "object") continue;

      this.collectSchemasFromRequestBody(httpMethod.requestBody);
      this.collectSchemasFromParameters(httpMethod.parameters);
      this.collectSchemasFromResponses(httpMethod.responses);
    }
  }

  private collectSchemasFromRequestBody(
    requestBody: RequestBody | undefined,
  ): void {
    if (!requestBody?.content) return;
    for (const contentType of Object.values(requestBody.content)) {
      this.collectSchemaFromReference(contentType);
    }
  }

  private collectSchemaFromReference(
    schemaObject: ContentType | Parameter,
  ): void {
    const possibleReferences = this.extractPossibleReferences(schemaObject);

    possibleReferences.forEach((ref) => {
      if (ref) {
        this.addSchemaByReference(ref);
      }
    });
  }

  private extractPossibleReferences(
    schemaObject: ContentType | Parameter,
  ): (string | undefined)[] {
    return [
      schemaObject?.schema?.$ref,
      schemaObject?.schema?.items?.$ref,
      schemaObject?.schema?.additionalProperties?.$ref,
    ];
  }

  private addSchemaByReference(reference: string): void {
    const schemaName = this.extractSchemaNameFromReference(reference);

    if (!schemaName || this.isSchemaAlreadyAdded(schemaName)) {
      return;
    }

    this.copySchemaToTarget(schemaName);
  }

  private extractSchemaNameFromReference(
    reference: string,
  ): string | undefined {
    return reference.split("/").pop();
  }

  private isSchemaAlreadyAdded(schemaName: string): boolean {
    return !!this.targetSwagger.components.schemas[schemaName];
  }

  private copySchemaToTarget(schemaName: string): void {
    const originalSchema = this.swagger.components.schemas[schemaName];

    if (originalSchema) {
      this.targetSwagger.components.schemas[schemaName] =
        this.normalizeSchemaValues(originalSchema);
    }
  }

  private collectSchemasFromParameters(
    parameters: Parameter[] | undefined,
  ): void {
    if (!Array.isArray(parameters)) return;
    for (const parameter of parameters) {
      this.collectSchemaFromReference(parameter);
    }
  }

  private collectSchemasFromResponses(
    responses: Record<string, Response> | undefined,
  ): void {
    if (!responses) return;
    for (const response of Object.values(responses)) {
      if (!response?.content) continue;
      for (const contentType of Object.values(response.content)) {
        this.collectSchemaFromReference(contentType);
      }
    }
  }

  private onlyRequestContentBodyType() {
    for (const [path, pathContent] of Object.entries(
      this.targetSwagger.paths,
    )) {
      for (const [method, item] of Object.entries(pathContent).filter(([m]) =>
        ["post", "put", "patch"].includes(m.toLocaleLowerCase()),
      )) {
        this.targetSwagger.paths[path][method] = {
          ...item,
          requestBody: {
            ...(item?.requestBody ?? {}),
            content: Object.fromEntries(
              Object.entries(item?.requestBody?.content ?? {}).filter(
                ([contentType]) =>
                  !this.excludeContentBodyTypes.includes(contentType),
              ),
            ),
          },
        };
      }
    }
  }

  private resolveAllSchemaReferences() {
    for (const schema of Object.values(this.targetSwagger.components.schemas)) {
      this.resolveNestedSchemaReferences(schema);
    }
  }

  private resolveNestedSchemaReferences(schema: Schema): void {
    if (!schema?.properties) return;

    for (const property of Object.values(schema.properties)) {
      if (this.isPropertyWithReferences(property)) {
        this.collectReferencesFromProperty(property);
      }
    }
  }

  private isPropertyWithReferences(property: Schema): boolean {
    return property.type === "array" || !!property.$ref;
  }

  private collectReferencesFromProperty(property: Schema): void {
    const possibleReferences = [
      property.$ref,
      property.items?.$ref,
      property.additionalProperties?.$ref,
      property.options?.$ref,
      property.parent?.$ref,
      property.root?.$ref,
    ];

    for (const ref of possibleReferences) {
      if (!ref) continue;

      const schemaName = this.extractSchemaNameFromReference(ref);
      if (!schemaName || this.isSchemaAlreadyAdded(schemaName)) continue;

      this.copySchemaToTarget(schemaName);

      const newSchema = this.targetSwagger.components.schemas[
        schemaName
      ] as Schema;

      if (newSchema) {
        this.resolveNestedSchemaReferences(newSchema);
      }
    }
  }

  private resolveAllSchemasRequiredProperties() {
    for (const schema of Object.values(this.targetSwagger.components.schemas)) {
      if (schema.type !== "object" || !schema.properties) continue;

      const requiredProperties = Object.keys(schema.properties).filter(
        (propName) => {
          const propSchema = schema.properties![propName];
          return (
            propSchema &&
            (!propSchema.hasOwnProperty("nullable") || !propSchema.nullable)
          );
        },
      );

      if (requiredProperties.length) {
        schema.required = requiredProperties;
      }
    }
  }
}
