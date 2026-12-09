<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# №TBD — `E_READONLY_FIELD`: мут-метод через поле `ro`. Это НЕ дефект компилятора — это D175, применённый к nova-polaris 0.2.4

**Замер 2026-12-08 00:40–00:50**, окно claude-limits, релизный компилятор
`nova-oracle 0.1.13`, Windows x64, тулчейн clang. Найдено при переводе
claude-limits на релиз: сборка остановилась на трёх ошибках в зависимости.

Записано, чтобы второй раз не искать дефект там, где его нет.

## Что произошло

```
nova-polaris 24f9d175…/src/auth.nv:352:5:     error: [E_READONLY_FIELD] cannot call the mut-method `append` through the chain `@…`
nova-polaris 24f9d175…/src/openapi.nv:117:17: error: [E_READONLY_FIELD] cannot call the mut-method `push` through the field `hoisted` of `built`
nova-polaris 24f9d175…/src/server.nv:496:5:    error: [E_READONLY_FIELD] cannot call the mut-method `insert` through the chain `@…`
```

`24f9d175` — nova-polaris **0.2.4**, закреплённая в `nova.lock.toml`; все три
строки остаются в тегах до v0.2.7 и в `main`.

## Минимальная проба (`a_red_ro_field`)

```nova
type Jar value {
    ro names []int
}

export fn Jar mut @put(n int) -> () {
    @names.push(n)
}

fn main() Io -> () {
    mut j = Jar { names: [] }
    j.put(3)
}
```

```
main.nv:11:5: error: [E_READONLY_FIELD] cannot call the mut-method `push` through the chain `@…`:
the chain crosses a field declared `ro`, and a `ro` field is a full freeze (D175)
```

| проба | поле | исход на 0.1.13 |
|---|---|---|
| `a_red_ro_field` | `ro names []int` | ❌ `E_READONLY_FIELD` |
| `b_green_mut_field` | `mut names []int` | ✅ PASS, печатает `len 1` |

## Почему это не дефект

Компилятор прав, и текст ошибки сам называет решение: приёмник `mut`, а поле
сквозь цепочку — `ro`; «`ro` — полная заморозка» (D175). В polaris форма
`ServerResponse mut @set_cookie` объявляет мут-приёмник и пишет в `@headers`,
который объявлен `ro`. До 0.1.13 проверка этого не ловила (на компиляторе от
2026-10-03 та же зависимость собиралась).

**ЧТО ИМЕННО ПОЧИНИЛО polaris 0.2.7, здесь не измерено:** три вызова в её
исходниках те же, а собирается она над http 0.3 чисто. Разница — в объявлении
поля или цепочки вокруг них; смотревший исходники сделает вывод быстрее, чем
эта проба.

## Для claude-limits

Выход — не обход, а обновление: http 0.3, tls 0.3, compress 0.2, полярис 0.2.7
(`nova.toml`, `nova.lock.toml`, 2026-12-07).

## Как воспроизвести

```sh
mkdir ../claude-limits-probe && printf '[package]\nname = "probe"\nversion = "0.0.0"\n' > ../claude-limits-probe/nova.toml
for p in probes/readonly-field-mut-method-through-chain/*.nv.txt; do
  cp "$p" ../claude-limits-probe/main.nv
  ./nova.sh build ../claude-limits-probe/main.nv -o ../claude-limits-probe/probe.exe
done
```
