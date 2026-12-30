package com.vitalguard.app.core

/**
 * Compact RFC 8259 JSON parser and serializer in pure Kotlin (zero external dependencies).
 * Compatible with Kotlin 1.9.22 and 2.0.21, JVM 17+, and Android API 26+.
 *
 * Supported types:
 *  - Map<String, Any?>
 *  - List<Any?>
 *  - String
 *  - Long / Int / Double
 *  - Boolean
 *  - null
 */
object MiniJson {

    class JsonException(message: String) : IllegalArgumentException(message)

    fun parse(input: String): Any? {
        val parser = Parser(input)
        val value = parser.parseValue()
        parser.skipWhitespace()
        if (!parser.isAtEnd()) {
            throw JsonException("Unexpected trailing content at position ${parser.pos}.")
        }
        return value
    }

    @Suppress("UNCHECKED_CAST")
    fun parseObject(input: String): Map<String, Any?> {
        val value = parse(input)
        return value as? Map<String, Any?>
            ?: throw JsonException("Expected JSON object at root.")
    }

    fun stringify(value: Any?, pretty: Boolean = false): String {
        val sb = StringBuilder()
        writeValue(sb, value, pretty, 0)
        return sb.toString()
    }

    private fun writeValue(sb: StringBuilder, value: Any?, pretty: Boolean, depth: Int) {
        when (value) {
            null -> sb.append("null")
            is Boolean -> sb.append(if (value) "true" else "false")
            is Int -> sb.append(value.toString())
            is Long -> sb.append(value.toString())
            is Short -> sb.append(value.toInt().toString())
            is Byte -> sb.append(value.toInt().toString())
            is Float -> {
                if (!value.isFinite()) throw JsonException("Cannot serialize non-finite float.")
                sb.append(value.toString())
            }
            is Double -> {
                if (!value.isFinite()) throw JsonException("Cannot serialize non-finite double.")
                if (value == value.toLong().toDouble() && value >= Long.MIN_VALUE && value <= Long.MAX_VALUE) {
                    sb.append(value.toString())
                } else {
                    sb.append(value.toString())
                }
            }
            is String -> writeString(sb, value)
            is Map<*, *> -> {
                if (value.isEmpty()) {
                    sb.append("{}")
                    return
                }
                sb.append('{')
                var first = true
                for ((k, v) in value) {
                    if (!first) sb.append(',')
                    first = false
                    if (pretty) {
                        sb.append('\n')
                        appendIndent(sb, depth + 1)
                    }
                    writeString(sb, k?.toString() ?: throw JsonException("Null map key."))
                    sb.append(if (pretty) ": " else ":")
                    writeValue(sb, v, pretty, depth + 1)
                }
                if (pretty) {
                    sb.append('\n')
                    appendIndent(sb, depth)
                }
                sb.append('}')
            }
            is Iterable<*> -> {
                val iterator = value.iterator()
                if (!iterator.hasNext()) {
                    sb.append("[]")
                    return
                }
                sb.append('[')
                var first = true
                while (iterator.hasNext()) {
                    val item = iterator.next()
                    if (!first) sb.append(',')
                    first = false
                    if (pretty) {
                        sb.append('\n')
                        appendIndent(sb, depth + 1)
                    }
                    writeValue(sb, item, pretty, depth + 1)
                }
                if (pretty) {
                    sb.append('\n')
                    appendIndent(sb, depth)
                }
                sb.append(']')
            }
            else -> throw JsonException("Unsupported JSON type: ${value::class.java.name}")
        }
    }

    private fun appendIndent(sb: StringBuilder, depth: Int) {
        for (i in 0 until depth) {
            sb.append("  ")
        }
    }

    private fun writeString(sb: StringBuilder, str: String) {
        sb.append('"')
        for (ch in str) {
            when (ch) {
                '"' -> sb.append("\\\"")
                '\\' -> sb.append("\\\\")
                '\b' -> sb.append("\\b")
                '\u000C' -> sb.append("\\f")
                '\n' -> sb.append("\\n")
                '\r' -> sb.append("\\r")
                '\t' -> sb.append("\\t")
                else -> {
                    if (ch.code < 0x20) {
                        sb.append("\\u")
                        sb.append(ch.code.toString(16).padStart(4, '0'))
                    } else {
                        sb.append(ch)
                    }
                }
            }
        }
        sb.append('"')
    }

    private class Parser(private val src: String) {
        var pos: Int = 0
        private val len: Int = src.length

        fun isAtEnd(): Boolean = pos >= len

        fun skipWhitespace() {
            while (pos < len) {
                when (src[pos]) {
                    ' ', '\t', '\n', '\r' -> pos++
                    else -> return
                }
            }
        }

        fun parseValue(): Any? {
            skipWhitespace()
            if (pos >= len) throw JsonException("Unexpected end of JSON input.")
            return when (src[pos]) {
                '{' -> parseObject()
                '[' -> parseArray()
                '"' -> parseString()
                't' -> parseLiteral("true", true)
                'f' -> parseLiteral("false", false)
                'n' -> parseLiteral("null", null)
                '-', in '0'..'9' -> parseNumber()
                else -> throw JsonException("Unexpected character '${src[pos]}' at position $pos.")
            }
        }

        private fun parseLiteral(expected: String, result: Any?): Any? {
            if (!src.regionMatches(pos, expected, 0, expected.length)) {
                throw JsonException("Expected '$expected' at position $pos.")
            }
            pos += expected.length
            return result
        }

        private fun parseObject(): Map<String, Any?> {
            expect('{')
            skipWhitespace()
            val map = LinkedHashMap<String, Any?>()
            if (peek() == '}') {
                pos++
                return map
            }
            while (true) {
                skipWhitespace()
                if (isAtEnd() || src[pos] != '"') {
                    throw JsonException("Expected string key at position $pos.")
                }
                val key = parseString()
                skipWhitespace()
                expect(':')
                val value = parseValue()
                map[key] = value
                skipWhitespace()
                when (peek()) {
                    ',' -> pos++
                    '}' -> {
                        pos++
                        return map
                    }
                    else -> throw JsonException("Expected ',' or '}' at position $pos.")
                }
            }
        }

        private fun parseArray(): List<Any?> {
            expect('[')
            skipWhitespace()
            val list = ArrayList<Any?>()
            if (peek() == ']') {
                pos++
                return list
            }
            while (true) {
                list.add(parseValue())
                skipWhitespace()
                when (peek()) {
                    ',' -> pos++
                    ']' -> {
                        pos++
                        return list
                    }
                    else -> throw JsonException("Expected ',' or ']' at position $pos.")
                }
            }
        }

        private fun parseString(): String {
            expect('"')
            val sb = StringBuilder()
            while (pos < len) {
                val ch = src[pos++]
                when (ch) {
                    '"' -> return sb.toString()
                    '\\' -> {
                        if (pos >= len) throw JsonException("Unterminated escape sequence.")
                        when (val esc = src[pos++]) {
                            '"' -> sb.append('"')
                            '\\' -> sb.append('\\')
                            '/' -> sb.append('/')
                            'b' -> sb.append('\b')
                            'f' -> sb.append('\u000C')
                            'n' -> sb.append('\n')
                            'r' -> sb.append('\r')
                            't' -> sb.append('\t')
                            'u' -> {
                                if (pos + 4 > len) throw JsonException("Incomplete unicode escape at $pos.")
                                val hex = src.substring(pos, pos + 4)
                                val code = hex.toIntOrNull(16)
                                    ?: throw JsonException("Invalid unicode escape '\\u$hex'.")
                                sb.append(code.toChar())
                                pos += 4
                            }
                            else -> throw JsonException("Invalid escape '\\$esc' at position ${pos - 1}.")
                        }
                    }
                    else -> {
                        if (ch.code < 0x20) {
                            throw JsonException("Unescaped control character at position ${pos - 1}.")
                        }
                        sb.append(ch)
                    }
                }
            }
            throw JsonException("Unterminated string literal.")
        }

        private fun parseNumber(): Number {
            val start = pos
            if (peek() == '-') pos++
            if (isAtEnd()) throw JsonException("Invalid number at position $start.")
            if (src[pos] == '0') {
                pos++
            } else if (src[pos] in '1'..'9') {
                while (pos < len && src[pos] in '0'..'9') pos++
            } else {
                throw JsonException("Invalid number digit '${src[pos]}' at position $pos.")
            }
            var isFloat = false
            if (peek() == '.') {
                isFloat = true
                pos++
                if (isAtEnd() || src[pos] !in '0'..'9') {
                    throw JsonException("Expected digit after decimal point at position $pos.")
                }
                while (pos < len && src[pos] in '0'..'9') pos++
            }
            if (peek() == 'e' || peek() == 'E') {
                isFloat = true
                pos++
                if (peek() == '+' || peek() == '-') pos++
                if (isAtEnd() || src[pos] !in '0'..'9') {
                    throw JsonException("Expected exponent digit at position $pos.")
                }
                while (pos < len && src[pos] in '0'..'9') pos++
            }
            val token = src.substring(start, pos)
            return if (isFloat) {
                token.toDoubleOrNull() ?: throw JsonException("Invalid floating-point number '$token'.")
            } else {
                token.toLongOrNull()
                    ?: token.toDoubleOrNull()
                    ?: throw JsonException("Invalid integer number '$token'.")
            }
        }

        private fun expect(expected: Char) {
            if (pos >= len || src[pos] != expected) {
                val got = if (pos >= len) "EOF" else "'${src[pos]}'"
                throw JsonException("Expected '$expected' but got $got at position $pos.")
            }
            pos++
        }

        private fun peek(): Char = if (pos < len) src[pos] else '\u0000'
    }
}
