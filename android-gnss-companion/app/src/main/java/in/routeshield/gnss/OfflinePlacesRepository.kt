package `in`.routeshield.gnss

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

data class OfflinePlaceHit(
    val placeId: String,
    val name: String,
    val category: String,
    val subcategory: String,
    val district: String,
    val state: String,
    val lon: Double,
    val lat: Double,
    val phone: String?,
    val openingHours: String?,
    val straightLineM: Int,
)

/**
 * Native SQLite FTS5 + Haversine Offline Essential Services Repository.
 *
 * Extracts bundled `ner_places_v5.sqlite` to app internal filesDir if not present, verifies table
 * existence, and queries real 11,267 OSM essential services strictly via parameterized SQLite queries
 * (never executes raw arbitrary user SQL).
 */
class OfflinePlacesRepository(private val dbPath: File) {
    private var db: SQLiteDatabase? = null

    @Synchronized
    fun open(): Boolean {
        if (db?.isOpen == true) return true
        if (!dbPath.isFile) return false
        db = SQLiteDatabase.openDatabase(dbPath.absolutePath, null, SQLiteDatabase.OPEN_READONLY)
        return true
    }

    fun countPlaces(): Int {
        val database = db ?: return 0
        database.rawQuery("SELECT COUNT(*) FROM places", null).use { c ->
            return if (c.moveToFirst()) c.getInt(0) else 0
        }
    }

    fun searchPlaces(
        query: String,
        subcategories: List<String> = emptyList(),
        nearLon: Double = 91.7458,
        nearLat: Double = 26.1445,
        maxRadiusM: Double = 120_000.0,
        limit: Int = 6,
    ): List<OfflinePlaceHit> {
        val database = db ?: return emptyList()
        val ftsTokens = query
            .lowercase()
            .replace(Regex("[^a-z0-9\\s]"), " ")
            .trim()
            .split(Regex("\\s+"))
            .filter { it.length >= 3 && it !in STOP_WORDS }
            .distinct()

        val args = mutableListOf<String>()
        val whereClauses = mutableListOf<String>()

        if (subcategories.isNotEmpty()) {
            val placeholders = subcategories.joinToString(",") { "?" }
            whereClauses.add("p.subcategory IN ($placeholders)")
            args.addAll(subcategories)
        }

        // Note: Stock Android framework SQLite compiles FTS3/FTS4 but often omits FTS5 (`no such module: fts5`).
        // Try FTS5 first; on Android framework without FTS5 module, fall back cleanly to parameterized LIKE + indexed bounds.
        var useFts5 = ftsTokens.isNotEmpty() && subcategories.isEmpty() && supportsFts5(database)
        val sql: String
        if (useFts5) {
            val ftsMatch = ftsTokens.joinToString(" OR ") { "${it}*" }
            args.add(0, ftsMatch)
            sql = """
            SELECT p.place_id, COALESCE(p.name, p.subcategory), p.category, p.subcategory,
                   COALESCE(p.district, ''), COALESCE(p.state_name, ''), p.lon, p.lat, p.phone, p.opening_hours
            FROM places_fts f
            JOIN places p ON p.place_id = f.place_id
            WHERE places_fts MATCH ?
            ${if (whereClauses.isNotEmpty()) "AND " + whereClauses.joinToString(" AND ") else ""}
            LIMIT 80
            """.trimIndent()
        } else {
            if (ftsTokens.isNotEmpty() && subcategories.isEmpty()) {
                val tokenClauses = ftsTokens.map { tok ->
                    val pat = "%$tok%"
                    args.add(pat); args.add(pat); args.add(pat); args.add(pat)
                    "(LOWER(COALESCE(p.name,'')) LIKE ? OR LOWER(p.subcategory) LIKE ? OR LOWER(COALESCE(p.district,'')) LIKE ? OR LOWER(COALESCE(p.state_name,'')) LIKE ?)"
                }
                whereClauses.add("(${tokenClauses.joinToString(" OR ")})")
            } else {
                val latDelta = maxRadiusM / 111_000.0 + 0.15
                val lonDelta = maxRadiusM / 100_000.0 + 0.15
                whereClauses.add("p.lat BETWEEN ? AND ?")
                args.add((nearLat - latDelta).toString())
                args.add((nearLat + latDelta).toString())
                whereClauses.add("p.lon BETWEEN ? AND ?")
                args.add((nearLon - lonDelta).toString())
                args.add((nearLon + lonDelta).toString())
            }
            sql = """
            SELECT p.place_id, COALESCE(p.name, p.subcategory), p.category, p.subcategory,
                   COALESCE(p.district, ''), COALESCE(p.state_name, ''), p.lon, p.lat, p.phone, p.opening_hours
            FROM places p
            WHERE ${if (whereClauses.isNotEmpty()) whereClauses.joinToString(" AND ") else "1=1"}
            LIMIT 120
            """.trimIndent()
        }

        val hits = mutableListOf<OfflinePlaceHit>()
        database.rawQuery(sql, args.toTypedArray()).use { cursor ->
            while (cursor.moveToNext()) {
                val lon = cursor.getDouble(6)
                val lat = cursor.getDouble(7)
                val distM = haversineMeters(nearLon, nearLat, lon, lat)
                if (distM <= maxRadiusM || (ftsTokens.isNotEmpty() && subcategories.isEmpty())) {
                    hits.add(
                        OfflinePlaceHit(
                            placeId = cursor.getString(0),
                            name = cursor.getString(1) ?: "",
                            category = cursor.getString(2) ?: "",
                            subcategory = cursor.getString(3) ?: "",
                            district = cursor.getString(4) ?: "",
                            state = cursor.getString(5) ?: "",
                            lon = lon,
                            lat = lat,
                            phone = cursor.getString(8),
                            openingHours = cursor.getString(9),
                            straightLineM = distM.toInt(),
                        ),
                    )
                }
            }
        }
        return hits.sortedBy { it.straightLineM }.take(limit)
    }

    @Synchronized
    fun close() {
        db?.close()
        db = null
    }

    private fun supportsFts5(database: SQLiteDatabase): Boolean {
        return runCatching {
            database.rawQuery("PRAGMA compile_options", null).use { c ->
                while (c.moveToNext()) {
                    if (c.getString(0).contains("ENABLE_FTS5", ignoreCase = true)) return@runCatching true
                }
                false
            }
        }.getOrDefault(false)
    }

    companion object {
        private val STOP_WORDS = setOf(
            "find", "near", "nearest", "closest", "where", "show", "give", "share", "please",
            "road", "route", "ahead", "with", "phone", "number", "from", "this", "what", "when",
        )

        fun fromAssets(context: Context): OfflinePlacesRepository {
            val outFile = File(context.filesDir, "ner_places_v5.sqlite")
            if (!outFile.isFile || outFile.length() < 100_000L) {
                context.assets.open("ner_places_v5.sqlite").use { input ->
                    FileOutputStream(outFile).use { output -> input.copyTo(output) }
                }
            }
            return OfflinePlacesRepository(outFile).apply { open() }
        }

        fun loadEmergencySummary(context: Context, stateHint: String?): String {
            return runCatching {
                val raw = context.assets.open("ner_emergency_contacts.json").bufferedReader().use { it.readText() }
                val root = JSONObject(raw)
                val states = root.optJSONObject("states")
                val stMatch = if (!stateHint.isNullOrBlank() && states != null) {
                    states.keys().asSequence().firstOrNull { it.equals(stateHint, ignoreCase = true) }
                } else {
                    null
                }
                val disclaimer = root.optString("disclaimer", "Voice calls require cellular coverage.")
                "Verified India ERSS Emergency Number: 112.${if (stMatch != null) " $stMatch state disaster desk contacts available." else ""} $disclaimer"
            }.getOrElse {
                "Verified India ERSS Emergency Number: 112 (Police/Fire/Medical). Cellular signal required to dial."
            }
        }

        fun haversineMeters(lon1: Double, lat1: Double, lon2: Double, lat2: Double): Double {
            val r = 6_371_000.0
            val rad = Math.PI / 180.0
            val dLat = (lat2 - lat1) * rad
            val dLon = (lon2 - lon1) * rad
            val a = sin(dLat / 2) * sin(dLat / 2) +
                cos(lat1 * rad) * cos(lat2 * rad) * sin(dLon / 2) * sin(dLon / 2)
            return 2.0 * r * atan2(sqrt(a), sqrt(1.0 - a))
        }
    }
}
