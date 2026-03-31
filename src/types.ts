export type Swagger = {
    openapi: string;
    info: Info;
    paths: Paths;
    components: Components;
    security: Security[];
};

export type Info = {
    title: string;
    version: string;
};

export type Components = {
    schemas: Schemas;
    securitySchemes: Record<string, SecurityScheme>;
};

export interface SecurityScheme {
    type: string;
    scheme?: string;
    bearerFormat?: string;
    name?: string;
    in?: string;
    flows?: Record<string, unknown>;
    openIdConnectUrl?: string;
}

export type Schemas = Record<string, Schema>;

export type Paths = Record<string, PathItem>;

export type Security = Record<string, string[]>;

// OpenAPI/Swagger specific interfaces
export interface Schema {
    type?: string;
    $ref?: string;
    items?: Schema;
    additionalProperties?: Schema;
    properties?: Record<string, Schema>;
    options?: Schema;
    parent?: Schema;
    root?: Schema;
    required?: string[];
    format?: string;
    nullable?: boolean;
}

export interface ContentType {
    schema?: Schema;
}

export interface Content {
    [mediaType: string]: ContentType;
}

export interface Parameter {
    name?: string;
    in?: string;
    required?: boolean;
    schema?: Schema;
}

export interface RequestBody {
    content?: Content;
    required?: boolean;
}

export interface Response {
    description?: string;
    content?: Content;
}

export interface HttpMethod {
    summary?: string;
    description?: string;
    operationId?: string;
    parameters?: Parameter[];
    requestBody?: RequestBody;
    responses?: Record<string, Response>;
    tags?: string[];
}

export interface PathItem {
    get?: HttpMethod;
    post?: HttpMethod;
    put?: HttpMethod;
    patch?: HttpMethod;
    delete?: HttpMethod;
    options?: HttpMethod;
    head?: HttpMethod;
    trace?: HttpMethod;
    [key: string]: HttpMethod | undefined;
}

export type Path = string
export type PathMethod = {
    path: string;
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS' | 'HEAD' | 'TRACE';
}
export type PathOption  = Path | PathMethod | (Path & PathMethod)