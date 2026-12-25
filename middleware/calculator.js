var moment = require("moment");
var monthDay = [ 31, -1, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31 ];
var _this = this;

var EARTH_RADIUS_MILES = 3958.8;

function toRadians(degrees) {
    return degrees * Math.PI / 180;
}

var self = {
    // Straight-line ("as the crow flies") distance between two points, in
    // miles, using the haversine formula. Not rounded.
    'distanceMiles': function(lat1, lon1, lat2, lon2) {
        var dLat = toRadians(lat2 - lat1);
        var dLon = toRadians(lon2 - lon1);
        var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
        var c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return EARTH_RADIUS_MILES * c;
    },

    // "Today" for a visitor: the local date their browser sent (YYYY-MM-DD) if
    // it is within one day of the server's date, which covers every time zone.
    // Anything else falls back to the server's date.
    'today': function(localDate) {
        var serverToday = moment().startOf('day');
        if (typeof localDate !== 'string') {
            return serverToday;
        }
        var date = moment(localDate, 'YYYY-MM-DD', true);
        var plausible = date.isValid() &&
            !date.isBefore(serverToday.clone().subtract(1, 'day'), 'day') &&
            !date.isAfter(serverToday.clone().add(1, 'day'), 'day');
        return plausible ? date : serverToday;
    },

    // The saved clean date of a record, as a moment, if it could have been
    // somebody's "today" by now, otherwise null. An organizer behind the
    // attendee's time zone can still save the record with that date.
    'savedCleanDate': function(record) {
        var serverTomorrow = moment().add(1, 'day');
        if (!record || !self.isValidCleanDate(record.year, record.month, record.day, serverTomorrow)) {
            return null;
        }
        return moment([Number(record.year), Number(record.month) - 1, Number(record.day)]);
    },

    // A clean date must be a real calendar date (no Feb 31) and not after
    // today (a moment; the server's date if left out).
    'isValidCleanDate' : function(year, month, day, today) {
        var y = Number(year), m = Number(month), d = Number(day);
        if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) {
            return false;
        }

        var date = moment([y, m - 1, d]);
        return date.isValid() && !date.isAfter(today || moment(), 'day');
    },

    'calculate' : function(year, month, day, today) {
        // invalid or future dates have no clean time to report
        if (!self.isValidCleanDate(year, month, day, today)) {
            return null;
        }

        // calculate the time
        var fromDate, toDate, daysBetween, monthsBetween, yearsBetween;
        var startDate = moment([Number(year), Number(month) - 1, Number(day)]);
        var endDate = today || moment();

        fromDate = startDate;
        toDate = endDate;

        var increment = 0;

        if (fromDate.date() > toDate.date()) {
            increment = monthDay[fromDate.month()];
        }

        if (increment == -1) {
            increment = fromDate.isLeapYear() ? 29 : 28;
        }

        if (increment !== 0) {
            daysBetween = (toDate.date() + increment) - fromDate.date();
            increment = 1;
        } else {
            daysBetween = toDate.date() - fromDate.date();
        }

        if ((fromDate.month() + increment) > toDate.month()) {
            monthsBetween = (toDate.month() + 12) - (fromDate.month() + increment);
            increment = 1;
        } else {
            monthsBetween = (toDate.month() - (fromDate.month() + increment));
            increment = 0;
        }

        yearsBetween = toDate.year() - (fromDate.year() + increment);

        var totaldaysDiff = endDate.diff(startDate, 'days');

        return {
            "years" : yearsBetween,
            "months" : monthsBetween,
            "days" : daysBetween,
            "totalDays" : totaldaysDiff
        };
    },

    'grandTotal': function(data) {
        var years = 0;
        var months = 0;
        var days = 0;
        var totalDays = 0;
        var totalMiles = 0;
        var travelerCount = 0;
        var farthestMiles = 0;

        if (data == null) return {
            days: 0,
            months: 0,
            years: 0,
            totalDays: 0,
            totalMiles: 0,
            travelerCount: 0,
            farthestMiles: 0
        };

        Object.keys(data).forEach(function(key) {
            var val = JSON.parse(data[key]);

            // Distance is independent of clean time: count it before the
            // date check so a bad date doesn't hide how far someone came.
            if (typeof val.miles === 'number' && Number.isFinite(val.miles)) {
                totalMiles += val.miles;
                travelerCount += 1;
                farthestMiles = Math.max(farthestMiles, val.miles);
            }

            var calculated = self.calculate(val.year, val.month, val.day);

            if (calculated === null) {
                // No name or date here: logs are not the place for them.
                console.warn("Skipping a record with an invalid or future clean date");
                return;
            }

            days += calculated.days;
            months += calculated.months;
            years += calculated.years;
            totalDays += calculated.totalDays;
        });

        if (days >= 30) {
            var addDays = days % 30;
            months += (days / 30);
            days = addDays;
        }

        if (months > 12) {
            var addMonths = months % 12;
            years += (months / 12);
            months = addMonths;
        }

        return {
            days: days,
            months: Math.floor(months),
            years: Math.floor(years),
            totalDays: totalDays,
            totalMiles: totalMiles,
            travelerCount: travelerCount,
            farthestMiles: farthestMiles
        };
    }
};

module.exports = self;