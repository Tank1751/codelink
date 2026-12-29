package app.stepoff

import android.content.Context
import android.content.pm.PackageManager
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.HealthConnectFeatures
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.metadata.DataOrigin
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import java.time.LocalDate
import java.time.Period
import java.time.ZoneId

/** Reads daily step totals from Health Connect. Only ever reads. */
class StepReader(context: Context) {
    private val context = context.applicationContext
    private val phoneSteps = PhoneSteps(this.context, Settings(this.context))

    fun health(): Health = when (HealthConnectClient.getSdkStatus(context)) {
        HealthConnectClient.SDK_AVAILABLE -> Health.OK
        HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED ->
            if (isInstalled(HEALTH_CONNECT_PACKAGE)) Health.UPDATE else Health.INSTALL
        else -> Health.UNAVAILABLE
    }

    suspend fun access(): Access {
        val health = health()
        if (health != Health.OK) return Access(health)
        val client = client()
        val granted = client.permissionController.getGrantedPermissions()
        val backgroundSupported = client.features.getFeatureStatus(
            HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_IN_BACKGROUND,
        ) == HealthConnectFeatures.FEATURE_STATUS_AVAILABLE
        val canRead = READ_STEPS in granted
        return Access(
            health = health,
            canRead = canRead,
            backgroundSupported = backgroundSupported,
            canBackground = canRead && backgroundSupported && READ_IN_BACKGROUND in granted,
        )
    }

    /** Daily totals from [source], or from everything merged by Health Connect when it is empty. */
    suspend fun daily(source: String): List<DaySteps> {
        val today = LocalDate.now()
        if (source.isNotEmpty()) return daysFrom(source, today)
        val merged = read(today, emptySet()).days
        // Nothing at all although apps did record steps: none of them is on the priority list.
        return merged.ifEmpty { sources().firstOrNull()?.let { daysFrom(it.id, today) }.orEmpty() }
    }

    /**
     * Health Connect's totals leave out apps that aren't on its priority list, even when asked for
     * that one app. Its own records are then added up instead.
     */
    private suspend fun daysFrom(source: String, today: LocalDate): List<DaySteps> {
        val origins = origins(source)
        return read(today, origins).days.ifEmpty {
            val zone = ZoneId.systemDefault()
            val parts = mutableListOf<DaySteps>()
            eachRecord(today, origins, MAX_PAGES_TO_ADD_UP) {
                parts += DaySteps(it.startTime.atZone(it.startZoneOffset ?: zone).toLocalDate(), it.count)
            }
            StepDays.tidy(parts, today)
        }
    }

    /** Every app that recorded steps in the past week, busiest first. */
    suspend fun sources(): List<StepSource> {
        val today = LocalDate.now()
        val packages = read(today, emptySet()).packages + recentWriters(today)
        val ids = packages.map { if (PhoneSteps.looksLikePhone(it)) PhoneSteps.ID else it }.distinct()
        return ids
            .map { id ->
                val days = daysFrom(id, today)
                StepSource(id, name(id), StepDays.stepsToday(days, today), StepDays.stepsThisWeek(days, today))
            }
            .sortedByDescending { it.week }
    }

    /** What people call [source]. */
    fun name(source: String): String = when (source) {
        "" -> context.getString(R.string.health_connect)
        PhoneSteps.ID -> context.getString(R.string.this_phone)
        else -> try {
            val manager = context.packageManager
            manager.getApplicationLabel(manager.getApplicationInfo(source, 0)).toString()
        } catch (e: PackageManager.NameNotFoundException) {
            source
        }
    }

    private class Reading(val days: List<DaySteps>, val packages: Set<String>)

    private suspend fun read(today: LocalDate, origins: Set<DataOrigin>): Reading {
        // Local dates rather than instants: Health Connect then cuts the days at local midnight,
        // also when the clocks change.
        val buckets = client().aggregateGroupByPeriod(
            AggregateGroupByPeriodRequest(
                metrics = setOf(StepsRecord.COUNT_TOTAL),
                timeRangeFilter = window(today),
                timeRangeSlicer = Period.ofDays(1),
                dataOriginFilter = origins,
            ),
        )
        val days = buckets.map { DaySteps(it.startTime.toLocalDate(), it.result[StepsRecord.COUNT_TOTAL] ?: 0) }
        return Reading(
            days = StepDays.tidy(days, today),
            packages = buckets.flatMap { it.result.dataOrigins }.map { it.packageName }.toSet(),
        )
    }

    /**
     * Merged totals only name the apps that won when several recorded the same walk, so this looks
     * at the records themselves, newest first and up to a sensible number.
     */
    private suspend fun recentWriters(today: LocalDate): Set<String> {
        val packages = mutableSetOf<String>()
        eachRecord(today, emptySet(), MAX_PAGES) { packages += it.metadata.dataOrigin.packageName }
        return packages
    }

    private suspend fun eachRecord(
        today: LocalDate,
        origins: Set<DataOrigin>,
        maxPages: Int,
        use: (StepsRecord) -> Unit,
    ) {
        var pageToken: String? = null
        repeat(maxPages) {
            val page = client().readRecords(
                ReadRecordsRequest(
                    recordType = StepsRecord::class,
                    timeRangeFilter = window(today),
                    dataOriginFilter = origins,
                    ascendingOrder = false,
                    pageToken = pageToken,
                ),
            )
            page.records.forEach(use)
            pageToken = page.pageToken
            if (pageToken.isNullOrEmpty()) return
        }
    }

    private fun window(today: LocalDate) =
        TimeRangeFilter.between(StepDays.first(today).atStartOfDay(), today.plusDays(1).atStartOfDay())

    private suspend fun origins(source: String): Set<DataOrigin> = when (source) {
        "" -> emptySet()
        PhoneSteps.ID -> phoneSteps.packages().map { DataOrigin(it) }.toSet()
        else -> setOf(DataOrigin(source))
    }

    private fun client() = HealthConnectClient.getOrCreate(context)

    private fun isInstalled(packageName: String) = try {
        context.packageManager.getPackageInfo(packageName, 0)
        true
    } catch (e: PackageManager.NameNotFoundException) {
        false
    }

    companion object {
        const val HEALTH_CONNECT_PACKAGE = "com.google.android.apps.healthdata"
        val READ_STEPS = HealthPermission.getReadPermission(StepsRecord::class)
        const val READ_IN_BACKGROUND = HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND
        private const val MAX_PAGES = 10

        /** Enough for one record a minute, all week. */
        private const val MAX_PAGES_TO_ADD_UP = 15
    }
}
