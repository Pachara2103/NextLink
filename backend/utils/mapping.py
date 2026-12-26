from pydantic import BaseModel

def columns_of[T: BaseModel](
    model: type[T], exclude: set[str] = frozenset()
) -> str:
    return ", ".join(f for f in model.model_fields if f not in exclude)

def placeholders_of[T: BaseModel](
    model: type[T], exclude: set[str] = frozenset()
) -> str:
    return ", ".join(f"%({f})s" for f in model.model_fields if f not in exclude)

def rows_to_models[T: BaseModel](cursor, model: type[T]) -> list[T]:
    cols = [d[0] for d in cursor.description]
    rows = cursor.fetchall()
    return [model(**dict(zip(cols, row))) for row in rows]

def assignments_of[T: BaseModel](
    model: type[T], exclude: set[str] = frozenset()
) -> str:
    return ", ".join(f"{f} = %({f})s" for f in model.model_fields if f not in exclude)
