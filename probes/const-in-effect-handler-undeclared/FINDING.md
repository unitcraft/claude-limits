<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# №TBD — приватная `const`, прочитанная в теле ОБРАБОТЧИКА ЭФФЕКТА, выпускается голым именем, и сборка падает

**Замер 2026-12-08 00:10–00:40**, окно claude-limits, релизный компилятор
`nova-oracle 0.1.13` (`nova 0.1.13`, архив `nova-oracle-0.1.13-windows-x86_64.zip`,
sha256 `7a04c3aa…6b3db`), Windows x64, тулчейн clang. Найдено при
`src/usage/fetch_test.nv` (обмен токена ZCode): `CC-FAIL` в C.

**Приоритет:** К2 — проверка типов принимает, `nova build`/`nova test` падает на C;
громко, тихой подмены значения нет.

## Репро — двенадцать строк (`c_red_in_effect_handler`)

```nova
const K = 7

type Probe effect {
    ask() -> int
}

fn main() Io -> () {
    ro got = with Probe = effect Probe {
        ask() -> int { K }
    } {
        Probe.ask()
    }
    println("${got}")
}
```

```
module-main.c:16:61: error: use of undeclared identifier 'K'
```

## Это №1399, переживший своё исправление в одной позиции

`probes/const-in-lambda-undeclared/` (№1399, 2026-09-30): константа модуля,
прочитанная в ЛЯМБДЕ, захватывается как переменная, и в месте создания замыкания
захват пишется голым именем. На 0.1.13 те семь строк **проходят** (`b_green_in_fn_value`)
— в обычной функции-значении дефект починен. В теле обработчика эффекта —
`with E = effect E { op() -> T { … } }` — он **стоит как стоял**: та же
приватная константа, то же голое имя в C, которого нет (у приватной константы имя с
префиксом модуля).

Механизм прочитан не был (C не сохранялся); родство asserted по картине ошибки,
а не по коду. Чинящему стоит смотреть туда же, где чинили №1399: сбор свободных
переменных тела обработчика.

## Оси

| проба | форма | исход на 0.1.13 |
|---|---|---|
| `a_green_direct` | константа прочитана прямо в `main` | ✅ PASS |
| `b_green_in_fn_value` | в теле функции-значения (семь строк №1399) | ✅ PASS |
| `c_red_in_effect_handler` | в теле обработчика эффекта, `fn main` | ❌ `use of undeclared identifier 'K'` |
| `d_green_exported_in_handler` | то же, константа `export` | ✅ PASS |
| `e_green_through_fn_in_handler` | то же, константа прочитана через функцию | ✅ PASS |
| `f_red_in_handler_test` | `c`, внутри `test`-блока | ❌ CC-FAIL, та же строка |

**`d` проходит не потому, что правильно:** `export const` выпускается в C с голым
именем (`probes/exported-const-loses-module-prefix/`), и оно совпадает с тем голым
именем, которым пишут захват. Обход через `export` — это обмен одного дефекта на
другой; обход через функцию (`e`) чист.

`NOVA_MULTI_TU` на исход не влияет: с `1` и с `0` — красный.

## Обход в claude-limits

Константы теста (`QUOTA_BODY`, `LOGIN_OK`, `LOGIN_REFUSED`) превращены в функции
с нулевыми аргументами — тело функции выпускается целиком там, где её вызывают.

## Как воспроизвести

Пробы лежат с расширением `.nv.txt`, чтобы пакет их не собирал. Каждая — целый
`main.nv`; пакет из одного файла, ВНЕ дерева другого пакета (внутри claude-limits
правило D78 отказывает: модуль `main` должен лежать в корне своего пакета):

```sh
mkdir ../claude-limits-probe && printf '[package]\nname = "probe"\nversion = "0.0.0"\n' > ../claude-limits-probe/nova.toml
for p in probes/const-in-effect-handler-undeclared/*.nv.txt; do
  cp "$p" ../claude-limits-probe/main.nv
  ./nova.sh build ../claude-limits-probe/main.nv -o ../claude-limits-probe/probe.exe   # f: ./nova.sh test ../claude-limits-probe/
done
```
