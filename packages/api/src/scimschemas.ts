// What /scim/v2 says about itself: RFC 7643 sections 5 to 8.7, with their errata (5368,
// 5607, 7522, 8011, 8417, 8475, 9018), and of a User and a Group only what is kept here.

const CORE = "urn:ietf:params:scim:schemas:core:2.0";
const MESSAGES = "urn:ietf:params:scim:api:messages:2.0";
export const URN = {
  user: `${CORE}:User`,
  group: `${CORE}:Group`,
  config: `${CORE}:ServiceProviderConfig`,
  resourceType: `${CORE}:ResourceType`,
  schema: `${CORE}:Schema`,
  list: `${MESSAGES}:ListResponse`,
  error: `${MESSAGES}:Error`,
} as const;

// The most a list gives at once; a client asks for the rest with startIndex.
export const MAX_RESULTS = 1000;

type Attribute = Record<string, unknown>;
type More = {
  required?: boolean;
  multiValued?: boolean;
  caseExact?: boolean;
  mutability?: string;
  uniqueness?: string;
  canonicalValues?: string[];
  referenceTypes?: string[];
};
const attribute = (name: string, type: string, description: string, more: More = {}): Attribute => ({
  name,
  type,
  multiValued: false,
  description,
  required: false,
  ...(type === "boolean" ? {} : { uniqueness: "none" }),
  ...(type === "boolean" || type === "integer" ? {} : { caseExact: false }),
  mutability: "readOnly",
  returned: "default",
  ...more,
});
const complex = (name: string, description: string, subAttributes: Attribute[], more: More = {}): Attribute => ({
  name,
  type: "complex",
  multiValued: false,
  description,
  required: true,
  mutability: "readOnly",
  returned: "default",
  ...more,
  subAttributes,
});
const required = { required: true };
const supported = attribute("supported", "boolean", "Whether the operation is supported.", required);
const uri = { referenceTypes: ["uri"], caseExact: true };
const external = { referenceTypes: ["external"], caseExact: true };
const editable = { mutability: "readWrite" };
const fixed = { mutability: "immutable" };

const TYPES = ["string", "complex", "boolean", "decimal", "integer", "dateTime", "reference"];
const attributeFields = [
  attribute("name", "string", "The attribute's name.", { required: true, caseExact: true }),
  attribute("type", "string", "The attribute's data type.", { required: true, canonicalValues: TYPES }),
  attribute("multiValued", "boolean", "Whether the attribute holds a list.", required),
  attribute("description", "string", "A human-readable description of the attribute.", { caseExact: true }),
  attribute("required", "boolean", "Whether the attribute is required."),
  attribute("canonicalValues", "string", "The canonical values, where there are any.", {
    multiValued: true,
    caseExact: true,
  }),
  attribute("caseExact", "boolean", "Whether a string attribute is case sensitive."),
  attribute("mutability", "string", "Whether the attribute can be changed.", {
    caseExact: true,
    canonicalValues: ["readOnly", "readWrite", "immutable", "writeOnly"],
  }),
  attribute("returned", "string", "When the attribute is in an answer.", {
    caseExact: true,
    canonicalValues: ["always", "never", "default", "request"],
  }),
  attribute("uniqueness", "string", "How unique a value must be.", {
    caseExact: true,
    canonicalValues: ["none", "server", "global"],
  }),
  attribute("referenceTypes", "string", "What a reference may point to.", { multiValued: true, caseExact: true }),
];

const schemas = [
  {
    id: URN.user,
    name: "User",
    description: "User Account",
    attributes: [
      attribute(
        "userName",
        "string",
        "What the provider calls the user. Not what they are called in Skoop, which starts out as this and is an owner's to change. REQUIRED.",
        { ...editable, required: true, uniqueness: "server" },
      ),
      attribute(
        "active",
        "boolean",
        "Whether the provider lets the user in. An owner of Skoop, or the user's groups, may keep them out all the same.",
        editable,
      ),
    ],
  },
  {
    id: URN.group,
    name: "Group",
    description: "Group",
    attributes: [
      attribute("displayName", "string", "A human-readable name for the Group. REQUIRED.", {
        ...editable,
        required: true,
      }),
      complex(
        "members",
        "A list of members of the Group.",
        [
          attribute("value", "string", "Identifier of the member of this Group.", { ...fixed, caseExact: true }),
          attribute("$ref", "reference", "The URI of the member of this Group.", {
            ...fixed,
            caseExact: true,
            referenceTypes: ["User"],
          }),
          attribute("type", "string", "The type of the member.", { ...fixed, canonicalValues: ["User"] }),
        ],
        { ...editable, multiValued: true, required: false },
      ),
    ],
  },
  {
    id: URN.config,
    name: "Service Provider Configuration",
    description: "Schema for representing the service provider's configuration",
    attributes: [
      attribute("documentationUri", "reference", "Where the service provider's documentation is.", external),
      complex("patch", "PATCH configuration options.", [supported]),
      complex("bulk", "Bulk configuration options.", [
        supported,
        attribute("maxOperations", "integer", "The maximum number of operations.", required),
        attribute("maxPayloadSize", "integer", "The maximum payload size in bytes.", required),
      ]),
      complex("filter", "FILTER options.", [
        supported,
        attribute("maxResults", "integer", "The maximum number of resources in a response.", required),
      ]),
      complex("changePassword", "Options for changing a password.", [supported]),
      complex("sort", "Sort result options.", [supported]),
      complex("etag", "ETag options.", [supported]),
      complex(
        "authenticationSchemes",
        "The supported ways to authenticate.",
        [
          attribute("type", "string", "The authentication scheme.", {
            required: true,
            canonicalValues: ["oauth", "oauth2", "oauthbearertoken", "httpbasic", "httpdigest"],
          }),
          attribute("name", "string", "The common authentication scheme name, e.g., HTTP Basic.", required),
          attribute("description", "string", "A description of the authentication scheme.", required),
          attribute("specUri", "reference", "Where the authentication scheme is specified.", external),
          attribute("documentationUri", "reference", "Where the scheme's use is documented.", external),
        ],
        { multiValued: true },
      ),
    ],
  },
  {
    id: URN.resourceType,
    name: "ResourceType",
    description: "Specifies the schema that describes a SCIM resource type",
    attributes: [
      attribute("id", "string", "The resource type's id, the same as its name."),
      attribute("name", "string", "The resource type name, e.g., 'User'.", {
        required: true,
        caseExact: true,
        uniqueness: "server",
      }),
      attribute("description", "string", "The resource type's human-readable description."),
      attribute("endpoint", "reference", "The resource type's endpoint relative to the Base URL, e.g., '/Users'.", {
        ...uri,
        required: true,
        uniqueness: "server",
      }),
      attribute("schema", "reference", "The resource type's primary schema URI.", { ...uri, required: true }),
      complex(
        "schemaExtensions",
        "The resource type's schema extensions.",
        [
          attribute("schema", "reference", "The URI of a schema extension.", { ...uri, required: true }),
          attribute("required", "boolean", "Whether the extension is required.", required),
        ],
        { multiValued: true, required: false },
      ),
    ],
  },
  {
    id: URN.schema,
    name: "Schema",
    description: "Specifies the schema that describes a SCIM schema",
    attributes: [
      attribute("id", "string", "The unique URI of the schema.", required),
      attribute("name", "string", "The schema's human-readable name.", required),
      attribute("description", "string", "The schema's human-readable description."),
      complex(
        "attributes",
        "The attributes of the schema.",
        [
          ...attributeFields,
          complex("subAttributes", "The sub-attributes of a complex attribute.", attributeFields, {
            multiValued: true,
            required: false,
          }),
        ],
        { multiValued: true },
      ),
    ],
  },
];

export const schemasAt = (base: string) =>
  schemas.map((s) => ({
    schemas: [URN.schema],
    ...s,
    meta: { resourceType: "Schema", location: `${base}/Schemas/${s.id}` },
  }));

export const resourceTypesAt = (base: string) =>
  [
    { name: "User", endpoint: "/Users", description: "User Account", schema: URN.user },
    { name: "Group", endpoint: "/Groups", description: "Group", schema: URN.group },
  ].map((type) => ({
    schemas: [URN.resourceType],
    id: type.name,
    ...type,
    meta: { resourceType: "ResourceType", location: `${base}/ResourceTypes/${type.name}` },
  }));

const NO = { supported: false };
export const configAt = (base: string) => ({
  schemas: [URN.config],
  patch: NO,
  bulk: { ...NO, maxOperations: 0, maxPayloadSize: 0 },
  filter: { supported: true, maxResults: MAX_RESULTS },
  changePassword: NO,
  sort: NO,
  etag: NO,
  authenticationSchemes: [
    { type: "oauthbearertoken", name: "Bearer token", description: "The token from auth.scim.token" },
  ],
  meta: { resourceType: "ServiceProviderConfig", location: `${base}/ServiceProviderConfig` },
});
