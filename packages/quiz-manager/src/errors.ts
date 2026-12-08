import { Schema } from "effect";

export class QuizNotFoundError extends Schema.TaggedError<QuizNotFoundError>()(
    "QuizNotFoundError",
    { id: Schema.String },
) {}
export class QuestionNotFoundError extends Schema.TaggedError<QuestionNotFoundError>()(
    "QuestionNotFoundError",
    { id: Schema.String },
) {}
export class TagNotFoundError extends Schema.TaggedError<TagNotFoundError>()(
    "TagNotFoundError",
    { id: Schema.String },
) {}
export class DuplicateTagError extends Schema.TaggedError<DuplicateTagError>()(
    "DuplicateTagError",
    { name: Schema.String },
) {}
export class AuthenticationError extends Schema.TaggedError<AuthenticationError>()(
    "AuthenticationError",
    { message: Schema.String },
) {}
export class ServiceUnavailableError extends Schema.TaggedError<ServiceUnavailableError>()(
    "ServiceUnavailableError",
    {},
) {}
export class DatabaseError extends Schema.TaggedError<DatabaseError>()(
    "DatabaseError",
    { operation: Schema.String, cause: Schema.Defect() },
) {}
